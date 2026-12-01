import { createHmac } from 'crypto';
import request from 'supertest';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../src/app';
import { prisma } from '../../src/lib/prisma';
import * as payouts from '../../src/modules/payouts/payouts.service';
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

const sale = (amount: number, method: 'CASH' | 'MTN_MOMO' = 'MTN_MOMO') =>
  prisma.payment.create({ data: { agencyId: a.id, purpose: 'PARCEL_FEE', method, amount, platformFee: amount / 10, status: 'SUCCEEDED', settledAt: new Date() } });
const mine = async () => (await as(a.email.owner).get('/payouts/mine')).body.data;
const account = { name: 'Alpha Voyages', phone: '670000000', channel: 'cm.mtn' };

describe("An agency's balance", () => {
  it('is Mobile Money sales minus our commission, minus our commission on cash sales', async () => {
    await sale(50_000);
    await sale(20_000, 'CASH'); // the agency already has this cash, but owes us 2 000
    expect((await mine()).balance).toMatchObject({ mobileMoneyNet: 45_000, cashCommission: 2000, available: 43_000 });
  });
  it('never counts failed payments, cash on delivery or badges', async () => {
    const data = { agencyId: a.id, method: 'MTN_MOMO' as const, amount: 99_000, platformFee: 0 };
    await prisma.payment.create({ data: { ...data, purpose: 'PARCEL_FEE', status: 'FAILED' } });
    await prisma.payment.create({ data: { ...data, purpose: 'SUBSCRIPTION', status: 'SUCCEEDED', platformFee: 99_000 } });
    expect((await mine()).balance.available).toBe(43_000);
  });
});

describe('Withdrawals', () => {
  it('need a payout account, then wait 24 h after a number change', async () => {
    expect((await as(a.email.owner).post('/payouts/mine/withdraw', {})).body.error.message).toContain('payout account');
    expect((await as(a.email.owner).put('/agencies/me/payout-account', { ...account, phone: '620000000' })).status).toBe(400);
    expect((await as(a.email.owner).put('/agencies/me/payout-account', account)).status).toBe(200);
    expect((await mine()).withdrawableAt).not.toBeNull();
    expect((await as(a.email.owner).post('/payouts/mine/withdraw', {})).body.error.message).toContain('24 hours');
    expect(await auditLine({ action: 'agency.payout_account', agencyId: a.id })).toBeTruthy();
    await prisma.agency.update({ where: { id: a.id }, data: { payoutAccountUpdatedAt: new Date(Date.now() - 25 * 3600_000) } });
  });
  it('are for the owner only, between the minimum and the balance', async () => {
    expect((await as(a.email.accountant).get('/payouts/mine')).status).toBe(200);
    expect((await as(a.email.accountant).post('/payouts/mine/withdraw', {})).status).toBe(403);
    expect((await as(a.email.agent).get('/payouts/mine')).status).toBe(403);
    expect((await as(a.email.owner).post('/payouts/mine/withdraw', { amount: 4999 })).status).toBe(400);
    expect((await as(a.email.owner).post('/payouts/mine/withdraw', { amount: 43_001 })).status).toBe(400);
    expect((await as(a.email.owner).post('/payouts/mine/withdraw', { amount: -1 })).status).toBe(400);
  });
  it('two withdrawals at the same second never send the same money twice', async () => {
    const results = await Promise.all([1, 2, 3].map(() => as(a.email.owner).post('/payouts/mine/withdraw', { amount: 30_000 })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(provider.transfers.size).toBe(1);
    expect((await mine()).balance.available).toBe(13_000);
  });
  it('succeed when Notch Pay confirms (sweep), and free the money when it fails', async () => {
    for (const t of provider.transfers.values()) t.status = 'complete';
    const moving = await prisma.payout.findFirstOrThrow({ where: { status: 'PROCESSING' } });
    provider.transfers.set(moving.providerRef!, { status: 'complete', reference: moving.providerRef!, merchant: moving.id });
    await prisma.payout.update({ where: { id: moving.id }, data: { lastCheckedAt: new Date(0) } });
    await payouts.sweep();
    expect((await prisma.payout.findUniqueOrThrow({ where: { id: moving.id } })).status).toBe('SUCCEEDED');

    provider.nextTransfer = 'failed';
    const failed = await as('team@transitpro.test').post(`/payouts/admin/agencies/${a.id}`, { amount: 10_000 });
    expect(failed.body.data.status).toBe('FAILED');
    expect((await mine()).balance.available).toBe(13_000);
    expect(await auditLine({ action: 'payout.pay_agency', entityId: a.id })).toBeTruthy();
  });
  it('a refused transfer is failed, and a transfer Notch Pay never saw frees the money', async () => {
    provider.refuse = true;
    expect((await as(a.email.owner).post('/payouts/mine/withdraw', { amount: 5000 })).body.data).toMatchObject({ status: 'FAILED', failureReason: 'PROVIDER_ERROR' });
    provider.refuse = false;
    const lost = await prisma.payout.create({ data: { agencyId: a.id, kind: 'AGENCY_PAYOUT', amount: 5000, recipientName: 'x', phone: '670000000', channel: 'cm.mtn', status: 'PROCESSING', createdAt: new Date(0) } });
    expect(await payouts.sync(lost.id)).toMatchObject({ status: 'FAILED', failureReason: 'NOT_SENT' });
  });
  it('a suspended agency is paid by the team, not by itself', async () => {
    await prisma.agency.update({ where: { id: a.id }, data: { status: 'SUSPENDED' } });
    expect((await as(a.email.owner).post('/payouts/mine/withdraw', { amount: 5000 })).status).toBe(403);
    expect((await as('team@transitpro.test').post(`/payouts/admin/agencies/${a.id}`, { amount: 5000 })).status).toBe(201);
    await prisma.agency.update({ where: { id: a.id }, data: { status: 'APPROVED' } });
    expect((await as('team@transitpro.test').post('/payouts/admin/agencies/unknown', {})).status).toBe(404);
  });
});

describe('Cash on delivery to the sender', () => {
  it('is sent by the sweep after the delivery', async () => {
    const { code, otp } = await arrivedParcel(a, { codAmount: 15_000, senderEmail: 'sender@x.cm' });
    provider.nextPayment = 'complete';
    await as(a.email.destAgent).post(`/parcels/${code}/cod-payment`, { method: 'MTN_MOMO' });
    expect((await as(a.email.destAgent).post(`/parcels/${code}/deliver`, { otp })).status).toBe(200);
    provider.nextTransfer = 'complete';
    await payouts.sweep();
    expect(await prisma.payout.findFirstOrThrow({ where: { kind: 'COD_TO_SENDER' } })).toMatchObject({ status: 'SUCCEEDED', amount: 15_000 });
    expect((await as('team@transitpro.test').get('/payouts/admin/history?kind=COD_TO_SENDER')).body.data.items[0].parcelCode).toBe(code);
  });
});

describe('Verified badge', () => {
  it('is paid by Mobile Money and extends for a year', async () => {
    expect((await as(a.email.agent).get('/agencies/me/badge')).status).toBe(403);
    const buy = () => as(a.email.owner).post('/agencies/me/badge', { method: 'MTN_MOMO', payerPhone: '670000000' });
    expect((await buy()).body.data.active).toBe(false);
    expect((await buy()).status).toBe(409); // waiting on the phone
    for (const t of provider.payments.values()) t.status = 'complete';
    const pay = await prisma.payment.findFirstOrThrow({ where: { purpose: 'SUBSCRIPTION', status: 'PENDING' } });
    await as(a.email.owner).get(`/payments/${pay.id}`);
    const badge = (await as(a.email.owner).get('/agencies/me/badge')).body.data;
    expect(badge).toMatchObject({ active: true, price: 25_000, months: 12 });
    expect((await buy()).status).toBe(400); // too early to renew
    expect((await as('team@transitpro.test').get('/agencies/admin/list?badge=active')).body.data.total).toBe(1);
  });
});

describe("TransitPro's own money", () => {
  it('is seen by the team, withdrawn by the master admin only', async () => {
    const team = (await as('team@transitpro.test').get('/payouts/admin/revenue')).body.data;
    const master = (await as('master@transitpro.test').get('/payouts/admin/revenue')).body.data;
    expect([team.canWithdraw, master.canWithdraw]).toEqual([false, true]);
    expect(master.totals.fromBadges).toBeGreaterThan(0);
    expect(master.wallet.providerBalance).toBe(123456);
    expect((await as('team@transitpro.test').post('/payouts/admin/withdraw', {})).status).toBe(403);
    expect((await as(a.email.owner).post('/payouts/admin/withdraw', {})).status).toBe(403);
    const max = master.wallet.available;
    expect((await as('master@transitpro.test').post('/payouts/admin/withdraw', { amount: max + 1 })).status).toBe(400);
    expect((await as('master@transitpro.test').post('/payouts/admin/withdraw', { amount: 100 })).status).toBe(400);
    provider.nextTransfer = 'complete';
    expect((await as('master@transitpro.test').post('/payouts/admin/withdraw', { amount: 5000 })).body.data.status).toBe('SUCCEEDED');
    expect(await auditLine({ action: 'payout.platform_withdraw' })).toMatchObject({ actorName: 'Master Admin', detail: '5000 FCFA' });
  });
  it('lists what is owed and every payment', async () => {
    const owed = (await as('team@transitpro.test').get('/payouts/admin/agencies')).body.data;
    expect(owed.map((x: { agencyId: string }) => x.agencyId)).toContain(a.id);
    const list = await as('team@transitpro.test').get('/agencies/admin/payments?status=SUCCEEDED&method=MTN_MOMO&purpose=PARCEL_FEE&q=alpha');
    expect(list.body.data.total).toBeGreaterThan(0);
  });
});

describe('Notch Pay callback', () => {
  const send = (body: object, signature?: string) => {
    const raw = JSON.stringify(body);
    return request(app)
      .post('/api/v1/payments/webhooks/notchpay')
      .set('Content-Type', 'application/json')
      .set('x-notch-signature', signature ?? createHmac('sha256', 'hsk_test_unit').update(raw).digest('hex'))
      .send(raw);
  };
  it('refuses a wrong signature', async () => {
    expect((await send({ reference: 'x' }, 'bad')).status).toBe(401);
  });
  it('never believes the message: the result is read from Notch Pay', async () => {
    const r = await as(a.email.agent).post('/parcels', parcelBody(a, { paymentMethod: 'MTN_MOMO' }));
    const id = r.body.data.parcel.payments[0].id;
    const ref = (await prisma.payment.findUniqueOrThrow({ where: { id } })).providerRef!;
    await send({ event: 'payment.complete', data: { reference: ref, status: 'complete' } });
    expect((await prisma.payment.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING'); // Notch Pay still says processing
    provider.payments.get(ref)!.status = 'complete';
    expect((await send({ data: { reference: ref } })).body.data.known).toBe(true);
    await send({ data: { reference: ref } }); // sent twice: settled once
    expect((await prisma.payment.findUniqueOrThrow({ where: { id } })).status).toBe('SUCCEEDED');
    expect((await send({ reference: 'unknown' })).body.data.known).toBe(false);
  });
  it('also follows transfers', async () => {
    const p = await prisma.payout.create({ data: { kind: 'AGENCY_PAYOUT', agencyId: a.id, amount: 5000, recipientName: 'x', phone: '670000000', channel: 'cm.mtn', status: 'PROCESSING', providerRef: 'trf.test_hook' } });
    provider.transfers.set('trf.test_hook', { status: 'complete', reference: 'trf.test_hook', merchant: p.id });
    expect((await send({ data: { transfer: { reference: 'trf.test_hook' } } })).body.data.known).toBe(true);
    expect((await prisma.payout.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('SUCCEEDED');
  });
});
