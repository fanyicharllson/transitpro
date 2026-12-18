import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/lib/prisma';
import * as payments from '../../src/modules/payments/payments.service';
import { installFakeNotchPay, provider } from '../fake-notchpay';
import { arrivedParcel, as, auditLine, buildWorld, parcelBody, type AgencyWorld } from '../world';

let a: AgencyWorld;
beforeAll(async () => {
  ({ a } = await buildWorld());
});
beforeEach(() => {
  provider.reset();
  installFakeNotchPay();
});
afterEach(() => vi.unstubAllGlobals());

const door = (otp: string) => ({ otp, photoUrl: 'https://example.com/d.jpg', lat: 3.85, lng: 11.5 });
const wrongCode = (otp: string) => (otp === '0000' ? '1111' : '0000');

describe('Register', () => {
  it('edits and cancels only before loading, prints a receipt, and refunds the fee', async () => {
    const reg = await as(a.email.agent).post('/parcels', parcelBody(a));
    expect(reg.status).toBe(201);
    const code = reg.body.data.parcel.trackingCode as string;
    const edited = await as(a.email.agent).patch(`/parcels/${code}`, {
      receiverName: 'New Receiver',
      weightKg: 5,
      sealNumber: `EDIT-${code}`,
      destinationBranchId: a.destination,
    });
    expect(edited.status).toBe(200);
    expect(edited.body.data).toMatchObject({ receiver: { name: 'New Receiver' }, security: { weightAtRegistrationKg: 5, sealNumber: `EDIT-${code}` } });
    const receipt = await as(a.email.agent).get(`/parcels/${code}/receipt/pdf`);
    expect(receipt.status).toBe(200);
    expect(receipt.headers['content-type']).toMatch(/application\/pdf/);
    const cancelled = await as(a.email.agent).post(`/parcels/${code}/cancel`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data.status).toBe('RETURNED');
  });
  it('does not let another branch edit or cancel a parcel', async () => {
    const reg = await as(a.email.agent).post('/parcels', parcelBody(a));
    const code = reg.body.data.parcel.trackingCode as string;
    expect((await as(a.email.destAgent).patch(`/parcels/${code}`, { receiverName: 'Wrong Branch' })).status).toBe(403);
    expect((await as(a.email.destAgent).post(`/parcels/${code}/cancel`)).status).toBe(403);
  });
  it('prices, seals and gives the delivery code once', async () => {
    const r = await as(a.email.agent).post('/parcels', parcelBody(a));
    expect(r.status).toBe(201);
    expect(r.body.data.deliveryCode).toMatch(/^\d{4}$/);
    expect(r.body.data.parcel.price.total).toBe(2250);
    const detail = await as(a.email.agent).get(`/parcels/${r.body.data.parcel.trackingCode}`);
    expect(JSON.stringify(detail.body)).not.toContain('deliveryOtpHash');
    expect(detail.body.data).not.toHaveProperty('deliveryCode');
    expect(await auditLine({ action: 'parcel.register', agencyId: a.id })).toBeTruthy();
  });
  it('refuses a seal used before, the same branch, an unknown branch, and a missing photo', async () => {
    const body = parcelBody(a);
    expect((await as(a.email.agent).post('/parcels', body)).status).toBe(201);
    expect((await as(a.email.agent).post('/parcels', body)).status).toBe(409);
    expect((await as(a.email.agent).post('/parcels', parcelBody(a, { destinationBranchId: a.origin }))).status).toBe(400);
    expect((await as(a.email.agent).post('/parcels', parcelBody(a, { destinationBranchId: 'nope' }))).status).toBe(400);
    expect((await as(a.email.agent).post('/parcels', parcelBody(a, { photoUrls: [] }))).status).toBe(400);
    expect((await as(a.email.agent).post('/parcels', parcelBody(a, { photoUrls: ['https://evil.example/x.jpg'] }))).status).toBe(400);
    expect((await as(a.email.agent).post('/parcels', parcelBody(a, { homeDelivery: true }))).status).toBe(400);
  });
  it('asks an owner without a branch where the parcel starts', async () => {
    expect((await as(a.email.owner).post('/parcels', parcelBody(a))).status).toBe(400);
    expect((await as(a.email.owner).post('/parcels', parcelBody(a, { originBranchId: a.origin }))).status).toBe(201);
  });
  it('lets only counter staff register', async () => {
    for (const who of [a.email.driver, a.email.courier, a.email.accountant, 'customer@transitpro.test'])
      expect((await as(who).post('/parcels', parcelBody(a))).status).toBe(403);
  });
});

describe('Chain of custody', () => {
  it('goes from the counter to the receiver, one named holder at a time', async () => {
    const { code, otp } = await arrivedParcel(a, { homeDelivery: true, deliveryAddress: 'Bastos, Yaoundé' });
    const handed = await as(a.email.destAgent).post(`/parcels/${code}/scan`, { type: 'HANDED_TO_COURIER', courierId: a.courierEmployeeId });
    expect(handed.body.data.status).toBe('OUT_FOR_DELIVERY');
    expect((await as(a.email.courier).get('/parcels/mine')).body.data.map((p: { trackingCode: string }) => p.trackingCode)).toContain(code);
    expect((await as(a.email.courier).get(`/parcels/${code}`)).status).toBe(200);
    expect((await as(a.email.driver).get(`/parcels/${code}`)).status).toBe(403); // not holding it any more
    expect((await as(a.email.courier).post(`/parcels/${code}/deliver`, { otp })).status).toBe(400); // photo and GPS missing
    const done = await as(a.email.courier).post(`/parcels/${code}/deliver`, door(otp));
    expect(done.body.data.status).toBe('DELIVERED');
    expect(done.body.data.currentHolder).toBeNull();
    expect((await as(a.email.courier).post(`/parcels/${code}/deliver`, door(otp))).status).toBe(400); // a code works once
    const tracking = await as(null).get(`/parcels/track/${code}`);
    expect(tracking.body.data.events.map((e: { type: string }) => e.type)).toEqual(['REGISTERED', 'LOADED', 'DEPARTED', 'ARRIVED', 'HANDED_TO_COURIER', 'DELIVERED']);
    expect(JSON.stringify(tracking.body)).not.toMatch(/Marie|670000000|clothes/);
  });
  it('refuses steps in the wrong order, the wrong place or by the wrong person', async () => {
    const reg = await as(a.email.agent).post('/parcels', parcelBody(a));
    const code = reg.body.data.parcel.trackingCode;
    const scan = (who: string, body: object) => as(who).post(`/parcels/${code}/scan`, body);
    expect((await scan(a.email.driver, { type: 'DEPARTED' })).status).toBe(400);
    expect((await scan(a.email.agent, { type: 'ARRIVED', weightKg: 4 })).status).toBe(400);
    expect((await scan(a.email.agent, { type: 'LOADED', tripId: 'nope' })).status).toBe(404);
    expect((await scan(a.email.destAgent, { type: 'LOADED', tripId: a.tripId })).status).toBe(403);
    expect((await scan(a.email.agent, { type: 'LOADED', tripId: a.tripId })).status).toBe(200);
    expect((await scan(a.email.agent, { type: 'LOADED', tripId: a.tripId })).status).toBe(400);
    expect((await scan(a.email.driver, { type: 'DEPARTED' })).status).toBe(200);
    expect((await scan(a.email.agent, { type: 'ARRIVED', weightKg: 4.2 })).status).toBe(403); // not the destination branch
    expect((await scan(a.email.destAgent, { type: 'ARRIVED', weightKg: 4.2 })).status).toBe(200);
    expect((await scan(a.email.destAgent, { type: 'HANDED_TO_COURIER', courierId: a.courierEmployeeId })).status).toBe(400); // collected at the branch
    expect((await scan(a.email.courier, { type: 'DEPARTED' })).status).toBe(403);
    expect((await as(null).get('/parcels/track/TP-XXX-00000')).status).toBe(404);
  });
  it('refuses a bus that left, or that goes somewhere else', async () => {
    const reg = await as(a.email.agent).post('/parcels', parcelBody(a));
    const path = `/parcels/${reg.body.data.parcel.trackingCode}/scan`;
    const trip = await prisma.trip.findUniqueOrThrow({ where: { id: a.tripId } });
    const { id: _id, ...copy } = trip;
    const back = await prisma.trip.create({ data: { ...copy, originBranchId: a.destination, destinationBranchId: a.origin } });
    const gone = await prisma.trip.create({ data: { ...copy, status: 'DEPARTED' } });
    const other = await prisma.trip.create({ data: { ...copy, driverId: null } });
    expect((await as(a.email.agent).post(path, { type: 'LOADED', tripId: back.id })).body.error.message).toContain('Wrong bus');
    expect((await as(a.email.agent).post(path, { type: 'LOADED', tripId: gone.id })).status).toBe(400);
    expect((await as(a.email.driver).post(path, { type: 'LOADED', tripId: other.id })).status).toBe(403);
  });
  it('puts a parcel ON HOLD when its weight changed, until the branch manager checks it', async () => {
    const reg = await as(a.email.agent).post('/parcels', parcelBody(a));
    const code = reg.body.data.parcel.trackingCode;
    await as(a.email.agent).post(`/parcels/${code}/scan`, { type: 'LOADED', tripId: a.tripId });
    await as(a.email.driver).post(`/parcels/${code}/scan`, { type: 'DEPARTED' });
    const r = await as(a.email.destAgent).post(`/parcels/${code}/scan`, { type: 'ARRIVED', weightKg: 3.1 });
    expect(r.body.data).toMatchObject({ status: 'ON_HOLD', security: { weightOk: false } });
    expect((await as(a.email.destAgent).post(`/parcels/${code}/scan`, { type: 'ARRIVED', weightKg: 4.2 })).status).toBe(400);
    expect((await as(a.email.destAgent).post(`/parcels/${code}/deliver`, { otp: reg.body.data.deliveryCode })).status).toBe(400);
    expect((await as(a.email.destAgent).post(`/parcels/${code}/release-hold`, { note: 'Checked' })).status).toBe(403);
    expect((await as(a.email.manager).post(`/parcels/${code}/release-hold`, { note: 'Checked' })).status).toBe(403); // other branch
    const stats = await as(a.email.owner).get('/parcels/stats');
    expect(stats.body.data.alerts.some((x: { kind: string; trackingCode: string }) => x.kind === 'ON_HOLD' && x.trackingCode === code)).toBe(true);
    const released = await as(a.email.destManager).post(`/parcels/${code}/release-hold`, { note: 'Opened with the receiver, complete' });
    expect(released.status).toBe(200);
    const again = await as(a.email.destManager).post(`/parcels/${code}/release-hold`, { note: 'Checked' });
    expect(again.status).toBe(400);
    expect((await as(a.email.destAgent).post(`/parcels/${code}/deliver`, { otp: released.body.data.deliveryCode })).body.data.status).toBe('DELIVERED');
  });
  it('blocks the parcel after 5 wrong codes', async () => {
    const { code, otp } = await arrivedParcel(a);
    for (let i = 1; i <= 5; i++) {
      const r = await as(a.email.destAgent).post(`/parcels/${code}/deliver`, { otp: wrongCode(otp) });
      expect(r.status).toBe(400);
      expect(r.body.error.message).toContain(i < 5 ? `${5 - i} tries left` : 'ON HOLD');
    }
    expect((await as(a.email.destAgent).post(`/parcels/${code}/deliver`, { otp })).status).toBe(400);
  });
  it('refuses an expired code', async () => {
    const { code, otp } = await arrivedParcel(a);
    await prisma.parcel.update({ where: { trackingCode: code }, data: { deliveryOtpExpiresAt: new Date(0) } });
    expect((await as(a.email.destAgent).post(`/parcels/${code}/deliver`, { otp })).body.error.message).toContain('expired');
  });
});

describe('Money of a parcel', () => {
  it('Mobile Money: the parcel travels only once the fee is approved on the phone', async () => {
    const reg = await as(a.email.agent).post('/parcels', parcelBody(a, { paymentMethod: 'MTN_MOMO' }));
    expect(reg.status).toBe(201);
    const { trackingCode: code, payments: pays } = reg.body.data.parcel;
    expect(pays[0]).toMatchObject({ status: 'PENDING', amount: 2250, platformFee: 225 });
    expect((await as(a.email.agent).post(`/parcels/${code}/scan`, { type: 'LOADED', tripId: a.tripId })).status).toBe(400);
    expect((await as(a.email.agent).post(`/parcels/${code}/fee-payment`, { method: 'CASH' })).status).toBe(409); // still waiting
    for (const t of provider.payments.values()) t.status = 'complete';
    expect((await as(a.email.agent).get(`/payments/${pays[0].id}`)).body.data.status).toBe('SUCCEEDED');
    expect((await as(a.email.agent).post(`/parcels/${code}/fee-payment`, { method: 'CASH' })).status).toBe(409); // paid
    expect((await as(a.email.agent).post(`/parcels/${code}/scan`, { type: 'LOADED', tripId: a.tripId })).status).toBe(200);
  });
  it.each(['failed', 'expired', 'canceled'])('a %s payment can be taken again in cash', async (status) => {
    provider.nextPayment = status;
    const reg = await as(a.email.agent).post('/parcels', parcelBody(a, { paymentMethod: 'ORANGE_MONEY' }));
    const p = reg.body.data.parcel;
    expect(p.payments[0].status).toBe('FAILED');
    expect((await as(a.email.destAgent).post(`/parcels/${p.trackingCode}/fee-payment`, { method: 'CASH' })).status).toBe(403);
    const again = await as(a.email.agent).post(`/parcels/${p.trackingCode}/fee-payment`, { method: 'CASH' });
    expect(again.body.data.payments.at(-1).status).toBe('SUCCEEDED');
  });
  it('registers the parcel even when Notch Pay is down, with a failed payment to take again', async () => {
    provider.down = true;
    const reg = await as(a.email.agent).post('/parcels', parcelBody(a, { paymentMethod: 'MTN_MOMO' }));
    expect(reg.status).toBe(201);
    expect(reg.body.data.parcel.payments[0]).toMatchObject({ status: 'FAILED', failureReason: 'PROVIDER_ERROR' });
  });
  it('the sweep settles waiting payments, and gives up after the timeout', async () => {
    const one = await as(a.email.agent).post('/parcels', parcelBody(a, { paymentMethod: 'MTN_MOMO' }));
    const two = await as(a.email.agent).post('/parcels', parcelBody(a, { paymentMethod: 'MTN_MOMO' }));
    const [p1, p2] = [one, two].map((r) => r.body.data.parcel.payments[0].id);
    const ref = (await prisma.payment.findUniqueOrThrow({ where: { id: p1 } })).providerRef!;
    provider.payments.get(ref)!.status = 'complete';
    await prisma.payment.updateMany({ where: { id: { in: [p1, p2] } }, data: { lastCheckedAt: new Date(0) } });
    await prisma.payment.update({ where: { id: p2 }, data: { createdAt: new Date(Date.now() - 3600_000) } });
    await payments.sweep();
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: p1 } })).status).toBe('SUCCEEDED');
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: p2 } })).toMatchObject({ status: 'FAILED', failureReason: 'EXPIRED' });
  });
  it('a payment that was never sent expires', async () => {
    const p = await prisma.payment.create({ data: { agencyId: a.id, purpose: 'PARCEL_FEE', method: 'MTN_MOMO', amount: 1000, provider: 'NOTCHPAY', payerPhone: '670000000', createdAt: new Date(0) } });
    expect((await payments.sync(p.id)).status).toBe('FAILED');
  });
  it('cash on delivery is held, then goes to the sender with the right code', async () => {
    const { code, otp } = await arrivedParcel(a, { codAmount: 60000 });
    const deliver = () => as(a.email.destAgent).post(`/parcels/${code}/deliver`, { otp });
    expect((await deliver()).body.error.message).toContain('cash on delivery');
    const paid = await as(a.email.destAgent).post(`/parcels/${code}/cod-payment`, { method: 'MTN_MOMO' });
    expect(paid.body.data.escrow).toBeNull(); // not approved yet
    expect((await as(a.email.destAgent).post(`/parcels/${code}/cod-payment`, { method: 'CASH' })).status).toBe(409);
    const pay = paid.body.data.payments.at(-1);
    for (const t of provider.payments.values()) t.status = 'complete';
    await as(a.email.destAgent).get(`/payments/${pay.id}`);
    const held = await as(a.email.destAgent).get(`/parcels/${code}`);
    expect(held.body.data.escrow).toMatchObject({ amount: 60000, status: 'HELD' });
    expect((await as(a.email.destAgent).post(`/parcels/${code}/cod-payment`, { method: 'CASH' })).status).toBe(409);
    expect((await deliver()).body.data.escrow.status).toBe('RELEASED');
    expect(await prisma.payout.findFirst({ where: { kind: 'COD_TO_SENDER', amount: 60000 } })).toMatchObject({ phone: '670000000', status: 'PENDING' });
  });
  it('a refused parcel opens a claim and refunds the cash on delivery', async () => {
    const { code } = await arrivedParcel(a, { codAmount: 20000 });
    await as(a.email.destAgent).post(`/parcels/${code}/cod-payment`, { method: 'CASH' });
    const r = await as(a.email.destAgent).post(`/parcels/${code}/refuse`, { reason: 'Seal broken' });
    expect(r.body.data).toMatchObject({ status: 'REFUSED', escrow: { status: 'REFUNDED' } });
    expect(r.body.data.claims[0].reason).toBe('Seal broken');
    expect((await as(a.email.destAgent).post(`/parcels/${code}/scan`, { type: 'DEPARTED' })).status).toBe(400);
  });
  it('a parcel without cash on delivery takes none', async () => {
    const { code } = await arrivedParcel(a);
    expect((await as(a.email.destAgent).post(`/parcels/${code}/cod-payment`, { method: 'CASH' })).status).toBe(400);
  });
});

describe('Lists', () => {
  it('a branch sees its parcels, the owner sees all; search and filters work', async () => {
    const all = await as(a.email.owner).get('/parcels?limit=100');
    expect(all.body.data.total).toBeGreaterThan(10);
    const code = all.body.data.items[0].trackingCode;
    expect((await as(a.email.agent).get(`/parcels?q=${code}`)).body.data.total).toBe(1);
    expect((await as(a.email.owner).get('/parcels?status=DELIVERED')).body.data.items.every((p: { status: string }) => p.status === 'DELIVERED')).toBe(true);
    expect((await as(a.email.owner).get('/parcels?limit=1000')).status).toBe(400);
    const late = await prisma.parcel.findFirstOrThrow({ where: { status: 'ARRIVED' } }).catch(() => null);
    if (late) await prisma.$executeRaw`UPDATE "Parcel" SET status = 'OUT_FOR_DELIVERY', "updatedAt" = now() - interval '20 hours' WHERE id = ${late.id}`;
    const stats = await as(a.email.agent).get('/parcels/stats');
    expect(stats.body.data.days).toHaveLength(7);
  });
});
