import type { Prisma, Role } from '@prisma/client';
import type { EmployeeRow, InvitePreview, Paginated, PendingInviteRow } from '@contracts/api-types';
import { prisma } from '../../lib/prisma';
import { inviteToken, sha256 } from '../../lib/codes';
import { queueEmail } from '../../lib/email';
import { badRequest, conflict, forbidden, notFound } from '../../lib/http-error';
import { hashPassword } from '../auth/auth.service';
import { inviteEmail } from './hr.emails';
import { createInviteSchema, type CreateInviteInput, type EmployeesQuery } from './hr.schemas';

// Owner: Lead (Fanyi Charllson), for Joy's HR module. Staff accounts only come from an invite.
//
//   Agency VERIFIED ......... the invite is emailed at once: a link valid INVITE_DAYS days, used once
//   Agency WAITING ........ the owner prepares the team: the invite is saved, NO email and NO account.
//                             The team approves the agency → every waiting invite is emailed (sendWaiting)
//   Agency REJECTED ........ nothing was sent; the invites keep waiting while the owner fixes the documents
//   Agency SUSPENDED ...... invites not accepted yet are cancelled
// Accepting creates the User + Employee with the role and branch chosen by the agency, never by the person.

const INVITE_DAYS = 7;

export const ROLE_NAME: Record<Role, string> = {
  CUSTOMER: 'customer',
  COUNTER_AGENT: 'counter agent',
  DRIVER: 'driver',
  COURIER: 'courier',
  BRANCH_MANAGER: 'branch manager',
  FLEET_MANAGER: 'fleet manager',
  HR_OFFICER: 'HR officer',
  ACCOUNTANT: 'accountant',
  AGENCY_OWNER: 'agency owner',
  PLATFORM_ADMIN: 'TransitPro team member',
};

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

const inviteInclude = { branch: { select: { name: true, city: true } }, agency: { select: { name: true, status: true } } } as const;
type InviteFull = Prisma.StaffInviteGetPayload<{ include: typeof inviteInclude }>;
const branchName = (b: { name: string; city: string } | null) => (b ? `${b.city} · ${b.name}` : null);

async function inviterName(id: string) {
  return (await prisma.user.findUnique({ where: { id }, select: { fullName: true } }))?.fullName ?? 'Your agency';
}

// A new token, a new expiry, then the email. Only for a verified agency.
async function send(invite: InviteFull) {
  const token = inviteToken();
  const expiresAt = new Date(Date.now() + INVITE_DAYS * 86_400_000);
  await prisma.staffInvite.update({ where: { id: invite.id }, data: { tokenHash: sha256(token), sentAt: new Date(), expiresAt } });
  queueEmail(
    inviteEmail(
      { email: invite.email, fullName: invite.fullName, role: invite.role, branchName: branchName(invite.branch), invitedBy: await inviterName(invite.invitedById) },
      invite.agency.name,
      token,
      INVITE_DAYS,
    ),
  );
}

function toRow(i: InviteFull, inviter: string): PendingInviteRow {
  const expired = !!i.expiresAt && i.expiresAt < new Date();
  return {
    id: i.id,
    fullName: i.fullName,
    email: i.email,
    phone: i.phone,
    role: i.role,
    branchName: branchName(i.branch),
    invitedBy: inviter,
    createdAt: i.createdAt.toISOString(),
    sentAt: i.sentAt?.toISOString() ?? null,
    expiresAt: i.expiresAt?.toISOString() ?? null,
    expired,
    status: !i.sentAt ? 'WAITING_APPROVAL' : expired ? 'EXPIRED' : 'SENT',
  };
}

// POST /hr/invites (owner, HR officer)
export async function createInvite(agencyId: string, input: CreateInviteInput, invitedById: string): Promise<PendingInviteRow> {
  if (input.branchId) {
    const branch = await prisma.branch.findFirst({ where: { id: input.branchId, agencyId }, select: { id: true } });
    if (!branch) throw badRequest('Unknown branch for this agency', { branchId: ['Choose one of your branches'] });
  }
  const taken = await prisma.user.findFirst({ where: { OR: [{ email: input.email }, ...(input.phone ? [{ phone: input.phone }] : [])] }, select: { email: true } });
  if (taken) {
    const field = taken.email === input.email ? 'email' : 'phone';
    throw conflict(`An account already uses this ${field}`, { [field]: [`This ${field} already has a TransitPro account`] });
  }
  const open = await prisma.staffInvite.findFirst({ where: { agencyId, email: input.email, acceptedAt: null, cancelledAt: null }, select: { id: true } });
  if (open) throw conflict('This person is already invited: resend the invite instead', { email: ['Already invited'] });

  const created = await prisma.staffInvite.create({ data: { ...input, agencyId, invitedById }, include: inviteInclude });
  if (created.agency.status === 'APPROVED') await send(created);
  const fresh = await prisma.staffInvite.findUniqueOrThrow({ where: { id: created.id }, include: inviteInclude });
  return toRow(fresh, await inviterName(invitedById));
}

// POST /hr/invites/bulk: many people at once. Each row is checked like a single invite; a bad row is skipped
// with its reason and never stops the others.
export async function createMany(agencyId: string, rows: Record<string, unknown>[], invitedById: string) {
  const created: PendingInviteRow[] = [];
  const skipped: { row: number; email: string; reason: string }[] = [];
  const seen = new Set<string>();
  for (const [i, row] of rows.entries()) {
    const email = typeof row.email === 'string' ? row.email.trim().toLowerCase() : '';
    const parsed = createInviteSchema.safeParse(row);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      skipped.push({ row: i + 1, email, reason: `${issue.path.join('.') || 'row'}: ${issue.message}` });
      continue;
    }
    if (seen.has(parsed.data.email)) {
      skipped.push({ row: i + 1, email, reason: 'Twice in the file' });
      continue;
    }
    seen.add(parsed.data.email);
    try {
      created.push(await createInvite(agencyId, parsed.data, invitedById));
    } catch (err) {
      skipped.push({ row: i + 1, email, reason: err instanceof Error ? err.message : 'Not invited' });
    }
  }
  return { created, skipped };
}

// GET /hr/invites: invites not accepted and not cancelled
export async function listInvites(agencyId: string): Promise<PendingInviteRow[]> {
  const rows = await prisma.staffInvite.findMany({ where: { agencyId, acceptedAt: null, cancelledAt: null }, include: inviteInclude, orderBy: { createdAt: 'desc' } });
  const names = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.invitedById))] } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]));
  return rows.map((r) => toRow(r, names.get(r.invitedById) ?? '—'));
}

async function openInvite(agencyId: string, id: string) {
  const invite = await prisma.staffInvite.findFirst({ where: { id, agencyId }, include: inviteInclude });
  if (!invite) throw notFound('Invite');
  if (invite.acceptedAt) throw badRequest('This person already joined');
  if (invite.cancelledAt) throw badRequest('This invite was cancelled');
  return invite;
}

// POST /hr/invites/:id/resend: a new link (the old one stops working)
export async function resend(agencyId: string, id: string): Promise<PendingInviteRow> {
  const invite = await openInvite(agencyId, id);
  if (invite.agency.status !== 'APPROVED') throw badRequest('Invites are sent when TransitPro verifies your agency');
  await send(invite);
  return toRow(await prisma.staffInvite.findUniqueOrThrow({ where: { id }, include: inviteInclude }), await inviterName(invite.invitedById));
}

// POST /hr/invites/:id/cancel: the link stops working
export async function cancel(agencyId: string, id: string): Promise<void> {
  await openInvite(agencyId, id);
  await prisma.staffInvite.update({ where: { id }, data: { cancelledAt: new Date(), tokenHash: null } });
}

// The agency was approved: the team prepared during the review gets its emails
export async function sendWaiting(agencyId: string): Promise<number> {
  const waiting = await prisma.staffInvite.findMany({ where: { agencyId, sentAt: null, acceptedAt: null, cancelledAt: null }, include: inviteInclude });
  for (const invite of waiting) await send(invite);
  return waiting.length;
}

// The agency was suspended: nobody new joins it
export async function cancelOpen(agencyId: string): Promise<void> {
  await prisma.staffInvite.updateMany({ where: { agencyId, acceptedAt: null, cancelledAt: null }, data: { cancelledAt: new Date(), tokenHash: null } });
}

// ─────────────── the invited person (public, with the link) ───────────────

async function byToken(token: string): Promise<InviteFull> {
  const invite = await prisma.staffInvite.findUnique({ where: { tokenHash: sha256(token) }, include: inviteInclude });
  // One answer for every bad case: a guessed link learns nothing
  if (!invite || invite.acceptedAt || invite.cancelledAt || !invite.expiresAt || invite.expiresAt < new Date()) {
    throw notFound('Invite', 'This invite link is not valid any more: ask your agency to send a new one');
  }
  if (invite.agency.status !== 'APPROVED') throw forbidden('Your agency cannot add staff right now, contact them');
  return invite;
}

export async function preview(token: string): Promise<InvitePreview> {
  const i = await byToken(token);
  return {
    agencyName: i.agency.name,
    agencyInitials: initials(i.agency.name),
    fullName: i.fullName,
    email: i.email,
    role: i.role,
    branchName: branchName(i.branch),
    invitedBy: await inviterName(i.invitedById),
    expiresAt: i.expiresAt!.toISOString(),
  };
}

// POST /hr/invites/:token/accept { password }: the account is made with what the AGENCY chose
export async function accept(token: string, password: string, fullName?: string) {
  const invite = await byToken(token);
  const passwordHash = await hashPassword(password);
  return prisma.$transaction(async (tx) => {
    // Used once, even with two clicks at the same second
    const { count } = await tx.staffInvite.updateMany({ where: { id: invite.id, acceptedAt: null, cancelledAt: null }, data: { acceptedAt: new Date(), tokenHash: null } });
    if (count !== 1) throw notFound('Invite', 'This invite link is not valid any more: ask your agency to send a new one');
    const taken = await tx.user.findFirst({ where: { OR: [{ email: invite.email }, ...(invite.phone ? [{ phone: invite.phone }] : [])] }, select: { id: true } });
    if (taken) throw conflict('An account already uses this email or phone: ask your agency');
    return tx.user.create({
      data: {
        email: invite.email,
        phone: invite.phone,
        fullName: fullName ?? invite.fullName,
        passwordHash,
        role: invite.role,
        agencyId: invite.agencyId,
        employee: { create: { agencyId: invite.agencyId, branchId: invite.branchId, jobTitle: ROLE_NAME[invite.role].replace(/^./, (c) => c.toUpperCase()) } },
      },
    });
  });
}

// ─────────────── staff list ───────────────

// GET /hr/employees: a branch manager sees their branch, the owner and HR everybody
export async function employees(agencyId: string, q: EmployeesQuery, viewer: { role: Role; branchId: string | null }): Promise<Paginated<EmployeeRow>> {
  const soon = new Date(Date.now() + 30 * 86_400_000);
  const where: Prisma.EmployeeWhereInput = {
    agencyId,
    ...(viewer.role === 'BRANCH_MANAGER' && viewer.branchId ? { branchId: viewer.branchId } : q.branchId ? { branchId: q.branchId } : {}),
    ...(q.role ? { user: { role: q.role } } : {}),
    ...(q.q
      ? { OR: [{ user: { fullName: { contains: q.q, mode: 'insensitive' } } }, { user: { email: { contains: q.q, mode: 'insensitive' } } }, { user: { phone: { contains: q.q } } }] }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.employee.findMany({
      where,
      include: { user: { select: { fullName: true, email: true, phone: true, role: true } }, branch: { select: { name: true, city: true } } },
      orderBy: [{ active: 'desc' }, { user: { fullName: 'asc' } }],
      skip: (q.page - 1) * q.limit,
      take: q.limit,
    }),
    prisma.employee.count({ where }),
  ]);
  return {
    items: rows.map((e) => ({
      id: e.id,
      fullName: e.user.fullName,
      email: e.user.email,
      phone: e.user.phone,
      role: e.user.role,
      jobTitle: e.jobTitle,
      branchName: branchName(e.branch),
      active: e.active,
      licenceExpiresAt: e.licenceExpiresAt?.toISOString() ?? null,
      licenceExpiringSoon: !!e.licenceExpiresAt && e.licenceExpiresAt < soon,
    })),
    page: q.page,
    limit: q.limit,
    total,
  };
}
