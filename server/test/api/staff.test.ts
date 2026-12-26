import request from 'supertest';
import bcrypt from 'bcryptjs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { app } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import { as, auditLine, buildWorld, PASSWORD, type AgencyWorld } from '../world';

let a: AgencyWorld, b: AgencyWorld;
beforeAll(async () => {
  ({ a, b } = await buildWorld());
});

// In tests the emails are printed (console.log is muted in test/setup/each.ts): read the link from there
function emailsTo(to: string): string[] {
  return vi
    .mocked(console.log)
    .mock.calls.map((c) => String(c[0]))
    .filter((t) => t.includes(`[EMAIL to ${to}]`));
}
const linkFor = (to: string) => {
  const all = emailsTo(to);
  return /\/invite\/([a-f0-9]{48})/.exec(all.at(-1) ?? '')?.[1];
};
const person = (n: number, over: object = {}) => ({ fullName: `Staff ${n}`, email: `staff${n}@mail.cm`, phone: `67700${String(n).padStart(4, '0')}`, role: 'COUNTER_AGENT', ...over });

describe('Invites of a verified agency', () => {
  it('the owner or HR invites; the email leaves at once', async () => {
    const r = await as(a.email.owner).post('/hr/invites', person(1, { branchId: a.origin }));
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ status: 'SENT', branchName: 'Douala · Akwa', expired: false });
    expect(linkFor('staff1@mail.cm')).toBeDefined();
    expect(await auditLine({ action: 'hr.invite', agencyId: a.id })).toBeTruthy();
  });
  it('refuses the wrong people, roles, branches and duplicates', async () => {
    for (const who of [a.email.agent, a.email.manager, a.email.accountant]) expect((await as(who).post('/hr/invites', person(2))).status).toBe(403);
    for (const role of ['AGENCY_OWNER', 'PLATFORM_ADMIN', 'CUSTOMER']) expect((await as(a.email.owner).post('/hr/invites', person(2, { role }))).status).toBe(400);
    expect((await as(a.email.owner).post('/hr/invites', person(2, { branchId: b.origin }))).status).toBe(400);
    expect((await as(a.email.owner).post('/hr/invites', person(1))).status).toBe(409);
    expect((await as(a.email.owner).post('/hr/invites', person(3, { email: a.email.agent }))).body.error.details).toHaveProperty('email');
  });
  it('the person sees the invite, chooses a password, and is staff with the role the agency chose', async () => {
    const token = linkFor('staff1@mail.cm')!;
    const preview = await as(null).get(`/hr/invites/${token}`);
    expect(preview.body.data).toMatchObject({ agencyName: 'alpha Voyages', role: 'COUNTER_AGENT', email: 'staff1@mail.cm', branchName: 'Douala · Akwa' });
    expect((await as(null).post(`/hr/invites/${token}/accept`, { password: 'short' })).status).toBe(400);
    const accepted = await request(app).post(`/api/v1/hr/invites/${token}/accept`).send({ password: PASSWORD, role: 'AGENCY_OWNER' });
    expect(accepted.status).toBe(201);
    expect(accepted.body.data.user).toMatchObject({ role: 'COUNTER_AGENT', agencyId: a.id });
    const cookie = String(accepted.headers['set-cookie'][0]).split(';')[0];
    expect((await request(app).get('/api/v1/parcels').set('Cookie', cookie)).status).toBe(200);
    expect((await as(null).post(`/hr/invites/${token}/accept`, { password: PASSWORD })).status).toBe(404); // once
    expect((await as(null).get(`/hr/invites/${token}`)).status).toBe(404);
  });
  it('a bad or made-up link learns nothing', async () => {
    expect((await as(null).get('/hr/invites/nope')).status).toBe(400);
    expect((await as(null).get(`/hr/invites/${'a'.repeat(48)}`)).status).toBe(404);
  });
  it('resend makes a new link and kills the old one; cancel kills it too', async () => {
    const r = await as(a.email.owner).post('/hr/invites', person(4, { role: 'DRIVER' }));
    const old = linkFor('staff4@mail.cm')!;
    expect((await as(a.email.owner).post(`/hr/invites/${r.body.data.id}/resend`)).status).toBe(200);
    const fresh = linkFor('staff4@mail.cm')!;
    expect(fresh).not.toBe(old);
    expect((await as(null).get(`/hr/invites/${old}`)).status).toBe(404);
    expect((await as(b.email.owner).post(`/hr/invites/${r.body.data.id}/cancel`)).status).toBe(404); // another agency
    expect((await as(a.email.owner).post(`/hr/invites/${r.body.data.id}/cancel`)).status).toBe(200);
    expect((await as(null).get(`/hr/invites/${fresh}`)).status).toBe(404);
    expect((await as(a.email.owner).post(`/hr/invites/${r.body.data.id}/resend`)).status).toBe(400);
  });
  it('an expired link asks for a new one', async () => {
    await as(a.email.owner).post('/hr/invites', person(5));
    const token = linkFor('staff5@mail.cm')!;
    await prisma.staffInvite.updateMany({ where: { email: 'staff5@mail.cm' }, data: { expiresAt: new Date(0) } });
    expect((await as(null).get(`/hr/invites/${token}`)).status).toBe(404);
    const row = (await as(a.email.owner).get('/hr/invites')).body.data.find((i: { email: string }) => i.email === 'staff5@mail.cm');
    expect(row.status).toBe('EXPIRED');
  });
  it('lists staff: everybody for the owner, their branch for a manager, nothing of another agency', async () => {
    const all = await as(a.email.owner).get('/hr/employees?limit=100');
    expect(all.body.data.items.map((e: { email: string }) => e.email)).toContain('staff1@mail.cm');
    expect(all.body.data.items.every((e: { email: string }) => !e.email.endsWith('@beta.test'))).toBe(true);
    const branch = await as(a.email.manager).get('/hr/employees?limit=100');
    expect(branch.body.data.items.every((e: { branchName: string }) => e.branchName === 'Douala · Akwa')).toBe(true);
    expect((await as(a.email.owner).get('/hr/employees?role=DRIVER&q=driver')).body.data.total).toBe(1);
    expect((await as(a.email.agent).get('/hr/employees')).status).toBe(403);
  });
});

describe('Bulk invites', () => {
  it('invites every good row, and says why the others were skipped', async () => {
    const rows = [
      { fullName: 'Bulk One', email: 'bulk1@mail.cm', role: 'DRIVER' },
      { fullName: 'Bulk Two', email: 'BULK2@mail.cm', phone: '677300002', role: 'COURIER', branchId: a.destination },
      { fullName: 'Bulk One again', email: 'bulk1@mail.cm', role: 'DRIVER' },
      { fullName: 'No mail', email: 'not-an-email', role: 'DRIVER' },
      { fullName: 'Boss', email: 'boss@mail.cm', role: 'AGENCY_OWNER' },
      { fullName: 'Already', email: a.email.agent, role: 'DRIVER' },
      { fullName: 'Elsewhere', email: 'else@mail.cm', role: 'DRIVER', branchId: b.origin },
    ];
    const r = await as(a.email.owner).post('/hr/invites/bulk', { invites: rows });
    expect(r.status).toBe(201);
    expect(r.body.data.created.map((c: { email: string }) => c.email)).toEqual(['bulk1@mail.cm', 'bulk2@mail.cm']);
    expect(r.body.data.skipped.map((s: { row: number }) => s.row)).toEqual([3, 4, 5, 6, 7]);
    expect(linkFor('bulk2@mail.cm')).toBeDefined();
    expect(await auditLine({ action: 'hr.invite_bulk', agencyId: a.id })).toBeTruthy();
  });
  it('limits the size and the people allowed', async () => {
    expect((await as(a.email.owner).post('/hr/invites/bulk', { invites: [] })).status).toBe(400);
    const many = Array.from({ length: 201 }, (_, i) => ({ fullName: 'X Y', email: `m${i}@mail.cm`, role: 'DRIVER' }));
    expect((await as(a.email.owner).post('/hr/invites/bulk', { invites: many })).status).toBe(400);
    expect((await as(a.email.agent).post('/hr/invites/bulk', { invites: [{ fullName: 'X Y', email: 'x@mail.cm', role: 'DRIVER' }] })).status).toBe(403);
  });
  it('the person can correct the name typed by the agency', async () => {
    const token = linkFor('bulk1@mail.cm')!;
    const r = await as(null).post(`/hr/invites/${token}/accept`, { password: PASSWORD, fullName: 'Jean Bulk Fotso' });
    expect(r.body.data.user).toMatchObject({ fullName: 'Jean Bulk Fotso', phone: null, role: 'DRIVER' });
  });
});

describe('Employee updates and payroll', () => {
  let hrEmail: string;
  let employeeId: string;

  it('updates branch, licence, salary and deactivates a staff account', async () => {
    hrEmail = 'hr.update@alpha.test';
    await prisma.user.create({
      data: {
        email: hrEmail,
        fullName: 'Payroll HR',
        role: 'HR_OFFICER',
        passwordHash: await bcrypt.hash(PASSWORD, 4),
        agencyId: a.id,
        employee: { create: { agencyId: a.id, branchId: a.origin, jobTitle: 'HR Officer' } },
      },
    });
    const employee = await prisma.employee.findFirstOrThrow({ where: { agencyId: a.id, user: { email: a.email.driver } } });
    employeeId = employee.id;
    const licenceExpiresAt = new Date(Date.now() + 90 * 86_400_000).toISOString();
    const updated = await as(hrEmail).patch(`/hr/employees/${employeeId}`, {
      branchId: a.destination,
      licenceExpiresAt,
      salary: 150000,
      active: false,
    });
    expect(updated.status).toBe(200);
    expect(updated.body.data).toMatchObject({ id: employeeId, branchName: 'Yaoundé · Mvan', salary: 150000, active: false });
    expect((await prisma.user.findUniqueOrThrow({ where: { email: a.email.driver }, select: { isActive: true } })).isActive).toBe(false);
    expect((await as(b.email.owner).patch(`/hr/employees/${employeeId}`, { salary: 1 })).status).toBe(404);
  });

  it('runs monthly payroll once and records salaries as Finance expenses', async () => {
    await prisma.employee.update({ where: { id: employeeId }, data: { active: true } });
    const secondEmployee = await prisma.employee.findFirst({
      where: { agencyId: a.id, id: { not: employeeId }, active: true },
    });
    expect(secondEmployee).not.toBeNull();
    await prisma.employee.update({ where: { id: secondEmployee!.id }, data: { salary: 200000 } });

    const run = await as(hrEmail).post('/hr/payroll/run', { month: '2026-12' });
    expect(run.status).toBe(201);
    expect(run.body.data.createdCount).toBe(2);
    expect(run.body.data.total).toBe(350000);

    const [first, second] = await Promise.all([
      as(hrEmail).post('/hr/payroll/run', { month: '2026-12' }),
      as(hrEmail).post('/hr/payroll/run', { month: '2026-12' }),
    ]);
    const runs = [first.body.data, second.body.data];
    expect(runs.reduce((sum, result) => sum + result.createdCount, 0)).toBe(0);
    expect(runs.reduce((sum, result) => sum + result.duplicateCount, 0)).toBe(4);

    const salaryExpenses = await prisma.expense.findMany({
      where: {
        agencyId: a.id,
        category: 'SALARY',
        description: { contains: '· 2026-12 ·' },
      },
    });
    expect(salaryExpenses).toHaveLength(2);
  });

  it('refuses future payroll months and hides salary from branch managers', async () => {
    expect((await as(hrEmail).post('/hr/payroll/run', { month: '2099-12' })).status).toBe(400);
    const listed = await as(a.email.manager).get('/hr/employees');
    expect(listed.status).toBe(200);
    for (const employee of listed.body.data.items as { salary: number | null }[]) {
      expect(employee.salary).toBeNull();
    }
  });

  it('does not let an HR officer deactivate themselves', async () => {
    const hr = await prisma.employee.findFirstOrThrow({ where: { agencyId: a.id, user: { email: hrEmail } } });
    expect((await as(hrEmail).patch(`/hr/employees/${hr.id}`, { active: false })).status).toBe(409);
  });
});

describe('Invites prepared during the review', () => {
  let owner: string;
  let agencyId: string;
  it('are saved with no email while the agency waits', async () => {
    const r = await as(null).post('/agencies/register', {
      agency: { name: 'Review Voyages', headOffice: 'Kribi', phone: '677100000', email: 'contact@review.cm' },
      owner: { fullName: 'Review Owner', email: 'owner@review.cm', phone: '677100001', password: PASSWORD },
    });
    agencyId = r.body.data.agency.id;
    owner = 'owner@review.cm';
    const branch = await as(owner).post('/agencies/me/branches', { name: 'Centre', city: 'Kribi', address: 'Port' });
    const inv = await as(owner).post('/hr/invites', person(10, { branchId: branch.body.data.id }));
    expect(inv.body.data).toMatchObject({ status: 'WAITING_APPROVAL', sentAt: null });
    await as(owner).post('/hr/invites', person(11));
    expect(emailsTo('staff10@mail.cm')).toHaveLength(0);
    expect((await as(owner).get('/hr/employees')).status).toBe(200);
    expect((await as(owner).post(`/hr/invites/${inv.body.data.id}/resend`)).status).toBe(403);
  });
  it('stay unsent when the agency is rejected', async () => {
    await as('team@transitpro.test').post(`/agencies/admin/${agencyId}/reject`, { reason: 'Licence missing' });
    expect(emailsTo('staff10@mail.cm')).toHaveLength(0);
    expect((await as(owner).get('/hr/invites')).body.data).toHaveLength(2);
    await as(owner).post('/agencies/me/resubmit');
  });
  it('all go out when the team approves the agency', async () => {
    await as('team@transitpro.test').post(`/agencies/admin/${agencyId}/approve`);
    expect(linkFor('staff10@mail.cm')).toBeDefined();
    expect(linkFor('staff11@mail.cm')).toBeDefined();
    expect((await as(owner).get('/hr/invites')).body.data.every((i: { status: string }) => i.status === 'SENT')).toBe(true);
  });
  it('are cancelled when the agency is suspended, and a link sent before stops working', async () => {
    const token = linkFor('staff11@mail.cm')!;
    await as('team@transitpro.test').post(`/agencies/admin/${agencyId}/suspend`, { reason: 'Complaints' });
    expect((await as(null).get(`/hr/invites/${token}`)).status).toBe(404);
    expect(await prisma.staffInvite.count({ where: { agencyId, cancelledAt: null } })).toBe(0);
  });
});
