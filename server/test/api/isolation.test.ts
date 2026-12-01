import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/lib/prisma';
import { installFakeNotchPay, provider } from '../fake-notchpay';
import { arrivedParcel, as, buildWorld, parcelBody, type AgencyWorld } from '../world';

// One agency (tenant) never sees or changes another agency's data, whatever the role or the id it sends.
let a: AgencyWorld, b: AgencyWorld;
let parcel: string, parcelId: string, payment: string;

beforeAll(async () => {
  provider.reset();
  installFakeNotchPay();
  ({ a, b } = await buildWorld());
  const r = await as(a.email.agent).post('/parcels', parcelBody(a, { paymentMethod: 'MTN_MOMO' }));
  parcel = r.body.data.parcel.trackingCode;
  parcelId = r.body.data.parcel.id;
  payment = r.body.data.parcel.payments[0].id;
});
afterAll(() => vi.unstubAllGlobals());

describe('Reading', () => {
  it.each(['owner', 'manager', 'agent', 'driver', 'courier'] as const)("agency B's %s cannot open a parcel of agency A", async (role) => {
    for (const id of [parcel, parcelId]) expect((await as(b.email[role]).get(`/parcels/${id}`)).status).toBe(404);
  });
  it("agency B's lists never contain agency A's parcels", async () => {
    expect((await as(b.email.owner).get('/parcels?limit=100')).body.data.total).toBe(0);
    expect((await as(b.email.owner).get(`/parcels?q=${parcel}`)).body.data.total).toBe(0);
    expect(Object.values((await as(b.email.owner).get('/parcels/stats')).body.data.byStatus).every((n) => n === 0)).toBe(true);
    expect((await as(b.email.courier).get('/parcels/mine')).body.data).toEqual([]);
  });
  it("agency B cannot read agency A's payments, and a customer cannot either", async () => {
    expect((await as(a.email.accountant).get(`/payments/${payment}`)).status).toBe(200);
    expect((await as(b.email.owner).get(`/payments/${payment}`)).status).toBe(404);
    expect((await as('customer@transitpro.test').get(`/payments/${payment}`)).status).toBe(404);
  });
  it('branches, documents, payouts and audit log are the own ones only', async () => {
    const branches = (await as(b.email.owner).get('/agencies/me/branches')).body.data.map((x: { id: string }) => x.id);
    expect(branches).toEqual(expect.arrayContaining([b.origin, b.destination]));
    expect(branches).not.toContain(a.origin);
    const audit = (await as(b.email.owner).get('/audit/mine?limit=100')).body.data.items;
    expect(audit.every((l: { agencyId: string }) => l.agencyId === b.id)).toBe(true);
    expect((await as(b.email.owner).get('/payouts/mine')).body.data.balance.available).toBe(0);
  });
  it('agency staff never reach the TransitPro team screens', async () => {
    for (const path of ['/agencies/admin/list', '/agencies/admin/overview', `/agencies/admin/${a.id}`, '/agencies/admin/payments', '/payouts/admin/agencies', '/payouts/admin/revenue', '/payouts/admin/history', '/audit/admin'])
      for (const role of ['owner', 'accountant', 'agent'] as const) expect((await as(b.email[role]).get(path)).status, `${role} ${path}`).toBe(403);
  });
});

describe('Writing', () => {
  it("agency B cannot change agency A's parcel", async () => {
    const tries: [string, object][] = [
      ['scan', { type: 'LOADED', tripId: b.tripId }],
      ['scan', { type: 'DEPARTED' }],
      ['deliver', { otp: '1234' }],
      ['refuse', { reason: 'not mine' }],
      ['cod-payment', { method: 'CASH' }],
      ['fee-payment', { method: 'CASH' }],
      ['release-hold', { note: 'not mine' }],
    ];
    for (const [what, body] of tries) expect((await as(b.email.owner).post(`/parcels/${parcel}/${what}`, body)).status, what).toBe(404);
    expect((await prisma.parcel.findUniqueOrThrow({ where: { id: parcelId } })).status).toBe('REGISTERED');
  });
  it("agency B cannot send a parcel to agency A's branch, load it on A's bus or give it to A's courier", async () => {
    expect((await as(b.email.agent).post('/parcels', parcelBody(b, { destinationBranchId: a.destination }))).status).toBe(400);
    expect((await as(b.email.owner).post('/parcels', parcelBody(b, { originBranchId: a.origin }))).status).toBe(400);
    const own = await as(b.email.agent).post('/parcels', parcelBody(b));
    expect((await as(b.email.agent).post(`/parcels/${own.body.data.parcel.trackingCode}/scan`, { type: 'LOADED', tripId: a.tripId })).status).toBe(404);
    const { code } = await arrivedParcel(b, { homeDelivery: true, deliveryAddress: 'Bastos' });
    expect((await as(b.email.destAgent).post(`/parcels/${code}/scan`, { type: 'HANDED_TO_COURIER', courierId: a.courierEmployeeId })).status).toBe(400);
  });
  it('an agencyId sent by the client is ignored', async () => {
    const r = await as(b.email.agent).post('/parcels', { ...parcelBody(b), agencyId: a.id });
    expect((await prisma.parcel.findUniqueOrThrow({ where: { id: r.body.data.parcel.id } })).agencyId).toBe(b.id);
  });
});
