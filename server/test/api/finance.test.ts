import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import { dayKey, recordExpense } from '../../src/modules/finance/finance.service';
import { arrivedParcel, as, auditLine, buildWorld, login, parcelBody, type AgencyWorld } from '../world';

let a: AgencyWorld, b: AgencyWorld;
let fleetA: string;
let busA: string;
beforeAll(async () => {
  ({ a, b } = await buildWorld());
  const owner = await prisma.user.findUniqueOrThrow({ where: { email: a.email.owner }, include: { employee: true } });
  const fleet = await prisma.user.create({
    data: { email: 'fleet@alpha.test', fullName: 'Fleet Alpha', role: 'FLEET_MANAGER', passwordHash: owner.passwordHash, agencyId: a.id, employee: { create: { agencyId: a.id, branchId: a.origin, jobTitle: 'Fleet manager' } } },
  });
  fleetA = fleet.email;
  busA = (await prisma.trip.findUniqueOrThrow({ where: { id: a.tripId } })).busId;
});

const employeeOf = async (email: string) => (await prisma.user.findUniqueOrThrow({ where: { email }, include: { employee: true } })).employee!.id;

describe('Expenses from other modules', () => {
  it('a fuel fill is saved with its expense, on the right bus', async () => {
    const r = await as(fleetA).post('/fleet/fuel', { busId: busA, liters: 120, cost: 102000, odometerKm: 1500 });
    expect(r.status).toBe(201);
    const e = await prisma.expense.findFirstOrThrow({ where: { agencyId: a.id, category: 'FUEL' } });
    expect(e).toMatchObject({ amount: 102000, busId: busA });
  });
  it('a paid repair is saved with its expense; a free one with none', async () => {
    const bus = await prisma.bus.create({ data: { agencyId: a.id, plateNumber: 'LT-777-ZZ', model: 'Coaster', capacity: 30 } });
    expect((await as(fleetA).post('/fleet/maintenance', { busId: bus.id, type: 'REPAIR', description: 'Brakes', cost: 85000 })).status).toBe(201);
    expect(await prisma.expense.count({ where: { busId: bus.id, category: 'MAINTENANCE', amount: 85000 } })).toBe(1);
  });
  it('refuses a bus or a branch of another agency, and a wrong amount: nothing is saved', async () => {
    const by = await employeeOf(a.email.owner);
    const otherBus = (await prisma.trip.findUniqueOrThrow({ where: { id: b.tripId } })).busId;
    const before = await prisma.expense.count();
    const bad = [
      { agencyId: a.id, category: 'FUEL' as const, amount: 1000, description: 'x', recordedById: by, busId: otherBus },
      { agencyId: a.id, category: 'OTHER' as const, amount: 1000, description: 'x', recordedById: by, branchId: b.origin },
      { agencyId: a.id, category: 'OTHER' as const, amount: 0, description: 'x', recordedById: by },
      { agencyId: a.id, category: 'OTHER' as const, amount: 10.5, description: 'x', recordedById: by },
    ];
    for (const input of bad) await expect(prisma.$transaction((tx) => recordExpense(tx, input))).rejects.toThrow();
    expect(await prisma.expense.count()).toBe(before);
  });
});

// ─────────────── Cash each person hands in ───────────────

const cashDay = (email: string) => employeeOf(email).then((employeeId) => prisma.cashRemittance.findFirst({ where: { employeeId, status: 'OPEN' }, include: { entries: true } }));
const codParcel = (over: object = {}) => arrivedParcel(a, { homeDelivery: true, deliveryAddress: 'Bastos, Yaoundé', codAmount: 30000, ...over });

describe('Cash taken by each person', () => {
  it("adds a cash parcel fee to the counter agent's day, at their branch", async () => {
    const r = await as(a.email.agent).post('/parcels', parcelBody(a));
    expect(r.status).toBe(201);
    const day = await cashDay(a.email.agent);
    expect(day).toMatchObject({ branchId: a.origin, amountDue: 2250, status: 'OPEN' });
    expect(day!.entries).toEqual([expect.objectContaining({ purpose: 'PARCEL_FEE', amount: 2250 })]);
  });
  it("adds cash on delivery to the courier's day, and takes it off when the parcel is refused", async () => {
    const kept = await codParcel();
    const refused = await codParcel();
    for (const p of [kept, refused]) {
      await as(a.email.destAgent).post(`/parcels/${p.code}/scan`, { type: 'HANDED_TO_COURIER', courierId: a.courierEmployeeId });
      expect((await as(a.email.courier).post(`/parcels/${p.code}/cod-payment`, { method: 'CASH' })).status).toBe(200);
    }
    expect((await cashDay(a.email.courier))!.amountDue).toBe(60000);
    expect((await as(a.email.courier).post(`/parcels/${refused.code}/refuse`, { reason: 'Seal broken' })).status).toBe(200);
    const day = await cashDay(a.email.courier);
    expect(day).toMatchObject({ branchId: a.destination, amountDue: 30000 });
    expect(day!.entries.map((e) => e.amount).sort((x, y) => x - y)).toEqual([-30000, 30000, 30000]);
  });
});

describe('Days of cash', () => {
  it('shows each manager their branch, the accountant every branch, a courier only their own', async () => {
    const names = async (email: string) => (await as(email).get('/finance/remittances')).body.data.rows.map((r: { employeeName: string }) => r.employeeName);
    expect(await names(a.email.manager)).toEqual(['agent alpha']);
    expect(await names(a.email.destManager)).toEqual(['courier alpha']);
    expect((await names(a.email.accountant)).sort()).toEqual(['agent alpha', 'courier alpha']);
    expect(await names(a.email.courier)).toEqual(['courier alpha']);
    // Every parcel registered so far was paid in cash to the agent (the cash-on-delivery ones too)
    const due = (await cashDay(a.email.agent))!.amountDue;
    const mine = (await as(a.email.manager).get('/finance/remittances')).body.data;
    expect(mine).toMatchObject({ branch: 'Akwa', open: { amount: due, people: 1 } });
    expect(mine.rows[0]).toMatchObject({ jobTitle: 'agent', amountDue: due, status: 'OPEN', breakdown: { tickets: 0, parcelFees: due, cashOnDelivery: 0 } });
    expect((await as(b.email.manager).get('/finance/remittances')).body.data.rows).toEqual([]);
    expect((await as('customer@transitpro.test').get('/finance/remittances')).status).toBe(403);
  });

  it('is closed only by the branch manager of that branch: SHORT needs a note, and it never changes again', async () => {
    const { id, amountDue: due } = (await cashDay(a.email.agent))!;
    const counted = due - 3000;
    const close = (who: string, body: object) => as(who).post(`/finance/remittances/${id}/close`, body);
    expect((await close(a.email.owner, { amountCounted: due })).status).toBe(403); // even the owner
    expect((await close(a.email.accountant, { amountCounted: due })).status).toBe(403);
    expect((await close(a.email.destManager, { amountCounted: due })).status).toBe(403); // another branch
    expect((await close(b.email.manager, { amountCounted: due })).status).toBe(404); // another agency
    expect((await close(a.email.manager, { amountCounted: counted })).status).toBe(400); // short without a note
    expect((await close(a.email.manager, { amountCounted: -5 })).status).toBe(400);

    const r = await close(a.email.manager, { amountCounted: counted, note: 'Change given twice to a passenger' });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ status: 'SHORT', amountDue: due, amountRemitted: counted, note: 'Change given twice to a passenger', closedBy: 'manager alpha' });
    expect(await auditLine({ action: 'finance.remittance_close', agencyId: a.id })).toBeTruthy();
    expect((await close(a.email.manager, { amountCounted: due })).status).toBe(409);
    expect(await prisma.cashRemittance.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'SHORT', amountRemitted: counted });

    // Cash taken after the day was closed opens a new day; the closed one stays in the history
    await as(a.email.agent).post('/parcels', parcelBody(a));
    const rows = (await as(a.email.manager).get('/finance/remittances')).body.data.rows;
    expect(rows.map((x: { status: string }) => x.status)).toEqual(['OPEN', 'SHORT']);
    const next = rows[0].id;
    const settled = await as(a.email.manager).post(`/finance/remittances/${next}/close`, { amountCounted: 2250 });
    expect(settled.body.data).toMatchObject({ status: 'SETTLED', amountRemitted: 2250, note: null });
  });

  it("gives the courier's app the cash in hand, what was collected and the days handed in", async () => {
    const r = await as(a.email.courier).get('/finance/remittances/mine');
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ inHand: 30000, branch: 'Mvan', handedIn: [] });
    expect(r.body.data.collected).toHaveLength(3);
    expect(r.body.data.collected.find((c: { amount: number }) => c.amount === -30000)).toMatchObject({ label: 'Given back · Marie Receiver' });
    expect(r.body.data.collected.every((c: { trackingCode: string }) => c.trackingCode.startsWith('TP-'))).toBe(true);

    const id = (await cashDay(a.email.courier))!.id;
    await as(a.email.destManager).post(`/finance/remittances/${id}/close`, { amountCounted: 30000 });
    const after = (await as(a.email.courier).get('/finance/remittances/mine')).body.data;
    expect(after).toMatchObject({ inHand: 0, collected: [], handedIn: [expect.objectContaining({ amountDue: 30000, amountRemitted: 30000, status: 'SETTLED' })] });
    expect((await as(a.email.accountant).get('/finance/remittances/mine')).status).toBe(403);
  });
});

// ─────────────── Numbers of the Finance page (agency B: every number is known) ───────────────

describe('Finance numbers', () => {
  const DAY = 86_400_000;
  let busB: string;
  beforeAll(async () => {
    const trip = await prisma.trip.findUniqueOrThrow({ where: { id: b.tripId } });
    busB = trip.busId;
    const customer = await prisma.user.findFirstOrThrow({ where: { email: 'customer@transitpro.test' } });
    const pay = (amount: number, over: object = {}) =>
      prisma.payment.create({ data: { agencyId: b.id, purpose: 'TICKET', method: 'MTN_MOMO', amount, platformFee: amount / 10, status: 'SUCCEEDED', settledAt: new Date(), payerPhone: '670000000', ...over } });
    const ticket = await pay(6000);
    await prisma.ticket.create({ data: { code: 'TK-FIN-1', tripId: b.tripId, passengerId: customer.id, passengerName: 'Marie Ekane', seatNumber: 5, status: 'PAID', price: 6000, paymentId: ticket.id } });
    await pay(4000, { settledAt: new Date(Date.now() - 7 * DAY) }); // the same day last week
    await pay(9999, { status: 'FAILED' });
    await pay(50000, { purpose: 'COD_COLLECTION', platformFee: 0 }); // belongs to the sender
    expect((await as(b.email.agent).post('/parcels', parcelBody(b))).status).toBe(201); // cash fee 2250, Douala → Yaoundé
    const by = await employeeOf(b.email.accountant);
    await prisma.expense.createMany({
      data: [
        { agencyId: b.id, category: 'FUEL', amount: 3000, description: 'Fuel', recordedById: by, busId: busB },
        { agencyId: b.id, category: 'OTHER', amount: 1000, description: 'Office · paper', recordedById: by },
      ],
    });
  });

  it('sums the week: revenue, change, expenses, margin, TransitPro fees and cash to hand in', async () => {
    const r = await as(b.email.accountant).get('/finance/summary?period=week');
    expect(r.status).toBe(200);
    const fees = await prisma.payment.aggregate({ where: { agencyId: b.id, status: 'SUCCEEDED', purpose: { in: ['TICKET', 'PARCEL_FEE'] }, settledAt: { gte: new Date(r.body.data.from) } }, _sum: { platformFee: true } });
    expect(r.body.data).toMatchObject({
      period: 'week',
      revenue: 8250,
      ticketRevenue: 6000,
      parcelRevenue: 2250,
      ticketsSold: 1,
      changeVsPreviousPercent: 106,
      expenses: { total: 4000, fuel: 3000, maintenance: 0, salary: 0, other: 1000 },
      margin: 4250,
      marginPercent: 52,
      platformFees: fees._sum.platformFee,
      cashToHandIn: { amount: 2250, people: 1 },
    });
    expect((await as(b.email.manager).get('/finance/summary?period=today')).body.data.revenue).toBe(8250);
    expect((await as(b.email.driver).get('/finance/summary')).status).toBe(403);
    expect((await as(b.email.accountant).get('/finance/summary?period=year')).status).toBe(400);
  });

  it('splits revenue and costs per route, per bus and per day', async () => {
    const range = `from=${new Date(Date.now() - 3 * DAY).toISOString()}&to=${new Date(Date.now() + 3 * DAY).toISOString()}`;
    const get = async (groupBy: string) => (await as(b.email.accountant).get(`/finance/revenue?${range}&groupBy=${groupBy}`)).body.data.rows;
    expect((await get('route'))[0]).toMatchObject({ label: 'Douala → Yaoundé', ticketRevenue: 6000, parcelRevenue: 2250, revenue: 8250, costs: 3000, margin: 5250, trips: 1 });
    expect((await get('bus')).find((x: { key: string }) => x.key === busB)).toMatchObject({ label: 'LT-002-BB', ticketRevenue: 6000, parcelRevenue: 0, costs: 3000, trips: 1 });
    const days = await get('day');
    expect(days).toHaveLength(6);
    expect(days.reduce((n: number, d: { revenue: number }) => n + d.revenue, 0)).toBe(8250);
    expect(days.reduce((n: number, d: { costs: number }) => n + d.costs, 0)).toBe(4000);
    expect((await as(b.email.accountant).get('/finance/revenue?groupBy=day')).status).toBe(400); // no period, no range
    expect((await as(b.email.accountant).get(`/finance/revenue?from=${new Date().toISOString()}&to=${new Date(Date.now() - DAY).toISOString()}`)).status).toBe(400);
  });

  it('lists payments newest first, phone numbers hidden, cash with its counter', async () => {
    const r = await as(b.email.accountant).get('/finance/payments?limit=10');
    expect(r.status).toBe(200);
    expect(r.body.data.total).toBe(5);
    const labels = r.body.data.items.map((p: { label: string }) => p.label);
    expect(labels).toContain('Ticket · Douala → Yaoundé · seat 5');
    expect(r.body.data.items.find((p: { purpose: string }) => p.purpose === 'PARCEL_FEE')).toMatchObject({ method: 'CASH', detail: 'Akwa counter' });
    expect(r.body.data.items.find((p: { amount: number }) => p.amount === 6000).detail).toBe('670 •• •• 00');
    expect(JSON.stringify(r.body)).not.toContain('670000000');
    expect((await as(b.email.accountant).get('/finance/payments?status=FAILED')).body.data.items).toEqual([expect.objectContaining({ amount: 9999 })]);
    expect((await as(b.email.courier).get('/finance/payments')).status).toBe(403);
    const ids = r.body.data.items.map((p: { id: string }) => p.id);
    const other = (await as(a.email.accountant).get('/finance/payments?limit=100')).body.data.items.map((p: { id: string }) => p.id);
    expect(other.filter((id: string) => ids.includes(id))).toEqual([]);
  });

  it('records an expense and lists the week with the total of each category', async () => {
    const r = await as(b.email.accountant).post('/finance/expenses', { amount: 6000, description: 'Road toll · Edéa' });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ category: 'OTHER', amount: 6000, source: 'FINANCE', recordedBy: 'accountant beta', recordedByRole: 'ACCOUNTANT' });
    const list = (await as(b.email.accountant).get('/finance/expenses?period=week')).body.data;
    expect(list.totals).toEqual({ ALL: 10000, FUEL: 3000, MAINTENANCE: 0, SALARY: 0, OTHER: 7000 });
    expect(list.items[0].description).toBe('Road toll · Edéa');
    const fuel = (await as(b.email.manager).get('/finance/expenses?category=FUEL')).body.data;
    expect(fuel.items).toEqual([expect.objectContaining({ source: 'FLEET', busPlate: 'LT-002-BB' })]);
    for (const bad of [{ amount: 10.5, description: 'Paper' }, { amount: 0, description: 'Paper' }, { amount: 500, description: 'x' }, { amount: 500, description: 'Paper', incurredAt: new Date(Date.now() + 2 * DAY).toISOString() }])
      expect((await as(b.email.accountant).post('/finance/expenses', bad)).status).toBe(400);
    expect((await as(b.email.courier).post('/finance/expenses', { amount: 500, description: 'Paper' })).status).toBe(403);
  });
});

// ─────────────── Monthly reports (real PDFs) ───────────────

describe('Monthly reports', () => {
  const thisMonth = dayKey(new Date()).slice(0, 7);
  const pdf = async (email: string, path: string) =>
    request(app)
      .get(`/api/v1/finance/reports/${path}`)
      .set('Cookie', await login(email))
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });

  it('makes each report as a PDF, shown or downloaded', async () => {
    for (const kind of ['monthly', 'cash', 'buses', 'parcels', 'staff']) {
      const r = await pdf(a.email.accountant, `${kind}?month=${thisMonth}`);
      expect(r.status).toBe(200);
      expect(r.headers['content-type']).toBe('application/pdf');
      expect(r.headers['content-disposition']).toBe(`inline; filename="transitpro-${kind}-${thisMonth}.pdf"`);
      expect((r.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    }
    const download = await pdf(a.email.manager, `monthly?month=${thisMonth}&branchId=${a.origin}&download=1`);
    expect(download.headers['content-disposition']).toMatch(/^attachment;/);
    expect(await auditLine({ action: 'finance.report', agencyId: a.id })).toBeTruthy();
  });

  it('refuses a month not started, a wrong month or kind, another agency’s branch and the wrong people', async () => {
    const next = new Date(Date.now() + 40 * 86_400_000);
    expect((await pdf(a.email.accountant, `monthly?month=${dayKey(next).slice(0, 7)}`)).status).toBe(400);
    expect((await pdf(a.email.accountant, 'monthly?month=2026-13')).status).toBe(400);
    expect((await pdf(a.email.accountant, `salaries?month=${thisMonth}`)).status).toBe(400);
    expect((await pdf(a.email.accountant, `monthly?month=${thisMonth}&branchId=${b.origin}`)).status).toBe(404);
    for (const who of [a.email.courier, a.email.driver, a.email.agent]) expect((await pdf(who, `monthly?month=${thisMonth}`)).status).toBe(403);
  });
});
