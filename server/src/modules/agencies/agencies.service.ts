import type { AgencyBadge, AgencyListItem, AgencyProfile, AgencyRegistered, BranchRow, Paginated, PendingAgency, PlatformOverview } from '@contracts/api-types';
import { prisma } from '../../lib/prisma';
import { queueEmail } from '../../lib/email';
import { addedByTeamEmail, applicationReceivedEmail, rejectedEmail, verifiedEmail } from './agencies.emails';
import { badRequest, conflict, notFound } from '../../lib/http-error';
import { hashPassword, publicUser } from '../auth/auth.service';
import type { CreateAgencyInput, RegisterAgencyInput } from './agencies.schemas';
import { agenciesToPay } from '../payouts/payouts.service';
import { sendWaiting } from '../hr/hr.service';
import { env } from '../../config/env';

// Owner: Lead (Fanyi Charllson). SaaS layer: agency sign-up and verification.

// "Étoile Voyages" → "etoile-voyages" (used in the public profile URL)
function slugify(name: string): string {
  return (
    name
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50) || 'agency'
  );
}

async function uniqueSlug(name: string): Promise<string> {
  const base = slugify(name);
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!(await prisma.agency.findUnique({ where: { slug }, select: { id: true } }))) return slug;
  }
}

const PUBLIC_BADGE_COLORS = ['#F5C46B', '#8FC7B6', '#A9B9E6', '#D9A5C1', '#A8C88A', '#E1A87A'];

function publicBadge(a: { id: string; slug: string; name: string; badgeUntil: Date | null; ratingAvg: number }): AgencyBadge {
  const words = a.name.normalize('NFD').replace(/[^A-Za-z0-9 ]/g, '').trim().split(/\s+/).filter(Boolean);
  const initials = words.slice(0, 2).map((word) => word[0]).join('').toUpperCase();
  const hash = [...a.slug].reduce((value, char) => (value * 31 + (char.codePointAt(0) ?? 0)) >>> 0, 7);
  return {
    id: a.id,
    slug: a.slug,
    name: a.name,
    initials,
    color: PUBLIC_BADGE_COLORS[hash % PUBLIC_BADGE_COLORS.length],
    verified: !!a.badgeUntil && a.badgeUntil > new Date(),
    rating: Math.round(a.ratingAvg * 10) / 10,
  };
}

export async function listPublic(query: { q?: string; sort: 'rating' | 'name'; page: number; limit: number }): Promise<Paginated<AgencyListItem>> {
  const where = {
    status: 'APPROVED' as const,
    ...(query.q
      ? {
          OR: [
            { name: { contains: query.q, mode: 'insensitive' as const } },
            { slug: { contains: query.q, mode: 'insensitive' as const } },
            { branches: { some: { city: { contains: query.q, mode: 'insensitive' as const } } } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.agency.findMany({
      where,
      include: { branches: { select: { city: true } }, _count: { select: { reviews: true } } },
      orderBy: query.sort === 'name'
        ? [{ name: 'asc' as const }, { ratingAvg: 'desc' as const }]
        : [{ ratingAvg: 'desc' as const }, { name: 'asc' as const }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.agency.count({ where }),
  ]);
  return {
    items: rows.map((agency) => ({
      ...publicBadge(agency),
      reviewCount: agency._count.reviews,
      cities: [...new Set(agency.branches.map((branch) => branch.city))].sort(),
    })),
    page: query.page,
    limit: query.limit,
    total,
  };
}

export async function publicProfile(slug: string): Promise<AgencyProfile> {
  const agency = await prisma.agency.findFirst({
    where: { slug, status: 'APPROVED' },
    include: {
      branches: { select: { id: true } },
      buses: { select: { busClass: true } },
      reviews: {
        where: { tripId: { not: null } },
        orderBy: { createdAt: 'desc' },
        take: 1,
        include: { trip: { select: { id: true } } },
      },
      _count: { select: { reviews: true } },
    },
  });
  if (!agency) throw notFound('Agency');

  const now = new Date();
  const doualaDay = new Date(now.getTime() + 3_600_000).toISOString().slice(0, 10);
  const from = new Date(`${doualaDay}T00:00:00+01:00`);
  const trips = await prisma.trip.findMany({
    where: {
      agencyId: agency.id,
      departureAt: { gte: from, lt: new Date(from.getTime() + 86_400_000) },
      status: { in: ['SCHEDULED', 'BOARDING', 'DEPARTED'] },
    },
    include: { destinationBranch: { select: { city: true } } },
    orderBy: { departureAt: 'asc' },
  });
  const ratings = await prisma.review.aggregate({
    where: { agencyId: agency.id, tripId: { not: null } },
    _avg: { onTime: true, comfort: true, parcels: true, staff: true },
  });
  const average = (value: number | null) => value === null ? 0 : Math.round(value * 10) / 10;
  const latest = agency.reviews[0];

  return {
    ...publicBadge(agency),
    reviewCount: agency._count.reviews,
    cities: [...new Set((await prisma.branch.findMany({ where: { agencyId: agency.id }, select: { city: true } })).map((branch) => branch.city))].sort(),
    verifiedAt: agency.verifiedAt?.toISOString() ?? agency.createdAt.toISOString(),
    since: (agency.verifiedAt ?? agency.createdAt).getUTCFullYear(),
    branchCount: agency.branches.length,
    busCount: agency.buses.length,
    classes: [...new Set(agency.buses.map((bus) => bus.busClass))],
    ratings: {
      onTime: average(ratings._avg.onTime),
      comfort: average(ratings._avg.comfort),
      parcels: average(ratings._avg.parcels),
      staff: average(ratings._avg.staff),
    },
    departuresToday: trips.map((trip) => ({
      tripId: trip.id,
      departureAt: trip.departureAt.toISOString(),
      destinationCity: trip.destinationBranch.city,
      price: trip.price,
    })),
    latestReview: latest
      ? {
          authorName: 'Verified passenger',
          comment: latest.comment ?? '',
          tripCode: latest.trip ? `TR-${latest.trip.id.slice(-4).toUpperCase()}` : '',
        }
      : null,
  };
}

// Agency (PENDING) + owner account + owner's Employee row, all or nothing
export async function registerAgency(input: RegisterAgencyInput): Promise<AgencyRegistered & { tokenVersion: number }> {
  const { agency, owner } = input;
  const taken = await prisma.user.findFirst({ where: { OR: [{ email: owner.email }, { phone: owner.phone }] } });
  if (taken) throw conflict('An account with this email or phone already exists. Log in, or use another email.');

  const passwordHash = await hashPassword(owner.password);
  const slug = await uniqueSlug(agency.name);

  const created = await prisma.$transaction(async (tx) => {
    const a = await tx.agency.create({
      data: { ...agency, slug, status: 'PENDING' },
      select: { id: true, name: true, slug: true, status: true },
    });
    const user = await tx.user.create({
      data: {
        fullName: owner.fullName,
        email: owner.email,
        phone: owner.phone,
        passwordHash,
        role: 'AGENCY_OWNER',
        agencyId: a.id,
        employee: { create: { agencyId: a.id, jobTitle: 'Owner' } },
      },
    });
    return { agency: a, user };
  });

  queueEmail(applicationReceivedEmail(created.agency.name, created.user));
  return { user: publicUser(created.user), agency: created.agency, tokenVersion: created.user.tokenVersion };
}

// A client organisation added by the TransitPro team (contract signed on paper): verified at once.
// The owner has no password yet: "Forgot password" with the code sent to their email sets it.
export async function createByTeam(input: CreateAgencyInput) {
  const { agency, owner, branches } = input;
  const taken = await prisma.user.findFirst({ where: { OR: [{ email: owner.email }, { phone: owner.phone }] } });
  if (taken) throw conflict('An account with this owner email or phone already exists');
  const slug = await uniqueSlug(agency.name);
  const created = await prisma.$transaction(async (tx) => {
    const a = await tx.agency.create({
      data: { ...agency, slug, status: 'APPROVED', verifiedAt: new Date(), branches: { create: branches } },
      select: { id: true, name: true, slug: true, status: true },
    });
    await tx.user.create({
      data: { ...owner, role: 'AGENCY_OWNER', agencyId: a.id, employee: { create: { agencyId: a.id, jobTitle: 'Owner' } } },
    });
    return a;
  });
  queueEmail(addedByTeamEmail(created.name, owner));
  return created;
}

// ─────────────── Branches ───────────────

export async function listBranches(agencyId: string): Promise<BranchRow[]> {
  return prisma.branch.findMany({
    where: { agencyId },
    select: { id: true, name: true, city: true, address: true },
    orderBy: [{ city: 'asc' }, { name: 'asc' }],
  });
}

export async function addBranch(agencyId: string, input: { name: string; city: string; address: string }): Promise<BranchRow> {
  const exists = await prisma.branch.findFirst({ where: { agencyId, name: input.name }, select: { id: true } });
  if (exists) throw conflict(`A branch called ${input.name} already exists`);
  return prisma.branch.create({ data: { agencyId, ...input }, select: { id: true, name: true, city: true, address: true } });
}

// ─────────────── TransitPro team (PLATFORM_ADMIN) ───────────────

export async function listPending(): Promise<PendingAgency[]> {
  const rows = await prisma.agency.findMany({
    where: { status: 'PENDING' },
    // Agencies that paid for the badge are checked first, then the oldest request
    orderBy: [{ badgeUntil: { sort: 'desc', nulls: 'last' } }, { createdAt: 'asc' }],
    include: {
      documents: { select: { id: true, type: true, mime: true, uploadedAt: true } },
      users: { where: { role: 'AGENCY_OWNER' }, select: { fullName: true, email: true, phone: true }, take: 1 },
    },
  });
  return rows.map((a) => ({
    id: a.id,
    name: a.name,
    slug: a.slug,
    headOffice: a.headOffice,
    phone: a.phone,
    email: a.email,
    rccmNumber: a.rccmNumber,
    niuNumber: a.niuNumber,
    badgeUntil: a.badgeUntil ? a.badgeUntil.toISOString() : null,
    documentTypes: a.documents.map((d) => d.type),
    documents: a.documents.map((d) => ({ id: d.id, type: d.type, mime: d.mime, uploadedAt: d.uploadedAt.toISOString() })),
    owner: a.users[0] ?? null,
    createdAt: a.createdAt.toISOString(),
  }));
}

export async function approve(id: string) {
  const agency = await prisma.agency.findUnique({ where: { id } });
  if (!agency) throw notFound('Agency');
  if (agency.status === 'APPROVED') throw badRequest('This agency is already approved');

  const [updated] = await prisma.$transaction([
    prisma.agency.update({
      where: { id },
      data: { status: 'APPROVED', verifiedAt: new Date(), rejectionReason: null },
      select: { id: true, name: true, slug: true, status: true },
    }),
    // The documents the team looked at are the verified ones (a later upload resets its flag)
    prisma.agencyDocument.updateMany({ where: { agencyId: id }, data: { verified: true } }),
  ]);
  queueEmail(verifiedEmail(agency));
  // The team the owner prepared during the review gets its invites now
  await sendWaiting(id);
  return updated;
}

// A rejected agency fixes its documents, then asks to be checked again: back to PENDING (the team sees it in the list)
export async function resubmit(agencyId: string) {
  const agency = await prisma.agency.findUnique({ where: { id: agencyId } });
  if (!agency) throw notFound('Agency');
  if (agency.status !== 'REJECTED') throw badRequest('Only a rejected agency can ask for a new check');
  return prisma.agency.update({ where: { id: agencyId }, data: { status: 'PENDING' }, select: { id: true, name: true, slug: true, status: true } });
}

export async function reject(id: string, reason: string) {
  const agency = await prisma.agency.findUnique({ where: { id } });
  if (!agency) throw notFound('Agency');
  if (agency.status !== 'PENDING') throw badRequest('Only an agency waiting for verification can be rejected');

  const updated = await prisma.agency.update({
    where: { id },
    data: { status: 'REJECTED', rejectionReason: reason },
    select: { id: true, name: true, slug: true, status: true },
  });
  queueEmail(rejectedEmail(agency, reason));
  return updated;
}

// TransitPro team overview: agencies, parcels and money across the whole platform, last 7 days.
// "volume" = every successful payment (tickets, parcel fees, cash on delivery); "commission" = our platformFee share.
const DOUALA_MS = 3600_000; // UTC+1 all year
const dayKey = (d: Date) => new Date(d.getTime() + DOUALA_MS).toISOString().slice(0, 10);

// Our commission on every successful sale (tickets + parcel fees), what we owe agencies, what we sent them
async function platformMoney(): Promise<PlatformOverview['money']> {
  const [commission, paidOut, owed] = await Promise.all([
    prisma.payment.aggregate({ where: { status: 'SUCCEEDED', purpose: { in: ['TICKET', 'PARCEL_FEE'] } }, _sum: { platformFee: true } }),
    prisma.payout.aggregate({ where: { kind: 'AGENCY_PAYOUT', status: 'SUCCEEDED' }, _sum: { amount: true } }),
    agenciesToPay(),
  ]);
  return {
    commissionAllTime: commission._sum.platformFee ?? 0,
    owedToAgencies: owed.reduce((n, a) => n + a.balance.available, 0),
    paidOutAllTime: paidOut._sum.amount ?? 0,
    minimumPayout: env.PAYOUT_MINIMUM,
  };
}

export async function overview(): Promise<PlatformOverview> {
  const today = dayKey(new Date());
  const start = new Date(Date.parse(`${today}T00:00:00+01:00`) - 6 * 86_400_000);
  const [byStatus, parcelsTotal, inTransit, onHold, delivered, paid, failed, signups, latest] = await Promise.all([
    prisma.agency.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.parcel.count(),
    prisma.parcel.count({ where: { status: { in: ['LOADED', 'IN_TRANSIT'] } } }),
    prisma.parcel.count({ where: { status: 'ON_HOLD' } }),
    prisma.parcel.count({ where: { status: 'DELIVERED', deliveredAt: { gte: start } } }),
    prisma.payment.findMany({ where: { status: 'SUCCEEDED', settledAt: { gte: start } }, select: { amount: true, platformFee: true, settledAt: true } }),
    prisma.payment.count({ where: { status: 'FAILED', createdAt: { gte: start } } }),
    prisma.agency.findMany({ where: { createdAt: { gte: start } }, select: { createdAt: true } }),
    prisma.agency.findMany({ orderBy: { createdAt: 'desc' }, take: 6, select: { id: true, name: true, headOffice: true, status: true, createdAt: true } }),
  ]);
  const count = (st: string) => byStatus.find((g) => g.status === st)?._count._all ?? 0;
  const days = Array.from({ length: 7 }, (_, i) => ({ date: dayKey(new Date(start.getTime() + i * 86_400_000 + 12 * 3600_000)), volume: 0, commission: 0, signups: 0 }));
  const byDay = new Map(days.map((d) => [d.date, d]));
  for (const p of paid) {
    const d = p.settledAt && byDay.get(dayKey(p.settledAt));
    if (d) {
      d.volume += p.amount;
      d.commission += p.platformFee;
    }
  }
  for (const a of signups) {
    const d = byDay.get(dayKey(a.createdAt));
    if (d) d.signups++;
  }
  return {
    agencies: { pending: count('PENDING'), approved: count('APPROVED'), rejected: count('REJECTED'), suspended: count('SUSPENDED') },
    parcels: { total: parcelsTotal, inTransit, onHold, deliveredThisWeek: delivered },
    days,
    week: {
      volume: days.reduce((n, d) => n + d.volume, 0),
      commission: days.reduce((n, d) => n + d.commission, 0),
      payments: paid.length,
      failed,
    },
    latestAgencies: latest.map((a) => ({ ...a, createdAt: a.createdAt.toISOString() })),
    badges: {
      active: await prisma.agency.count({ where: { status: 'APPROVED', badgeUntil: { gt: new Date() } } }),
      waitingVerification: await prisma.agency.count({ where: { status: 'PENDING', badgeUntil: { gt: new Date() } } }),
    },
    money: await platformMoney(),
  };
}
