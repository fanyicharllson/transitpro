import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { app } from '../../src/app';
import { listOperations } from '../../src/openapi';
import { prisma } from '../../src/lib/prisma';
import { as, auditLine, buildWorld, PASSWORD, type AgencyWorld } from '../world';

let a: AgencyWorld;
beforeAll(async () => {
  ({ a } = await buildWorld());
});

describe('API: versions, errors, documentation', () => {
  it('answers on /api/v1 and on the old /api address', async () => {
    const v1 = await request(app).get('/api/v1/health');
    expect(v1.status).toBe(200);
    expect(v1.headers['api-version']).toBe('1');
    expect((await request(app).get('/api/health')).status).toBe(200);
    expect((await request(app).get('/api/v2/health')).status).toBe(404);
  });
  it('is ready when the database answers', async () => {
    const r = await request(app).get('/api/v1/health/ready');
    expect(r.body.data.status).toBe('ready');
  });
  it('always answers errors in the same shape', async () => {
    for (const r of [
      await request(app).get('/api/v1/nothing'),
      await request(app).post('/api/v1/auth/login').send({ email: 'x' }),
      await request(app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send('{broken'),
      await request(app).post('/api/v1/auth/login').set('Content-Type', 'text/plain').send('hello'),
      await request(app).get('/api/v1/parcels'),
      await request(app).post('/api/v1/auth/login').send({ email: 'a@b.cm', password: 'x'.repeat(200_000) }),
    ]) {
      expect(r.status).toBeGreaterThanOrEqual(400);
      expect(r.body.error).toMatchObject({ code: expect.any(String), message: expect.any(String) });
    }
  });
  it('refuses writes coming from another website', async () => {
    const r = await request(app).post('/api/v1/auth/login').set('Origin', 'https://evil.example').send({ email: a.email.owner, password: PASSWORD });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('BAD_ORIGIN');
  });
  it('documents every route, each with a title', async () => {
    const ops = listOperations();
    expect(ops.length).toBeGreaterThan(70);
    expect(ops.filter((o) => !o.summary).map((o) => `${o.method} ${o.path}`)).toEqual([]);
    const doc = await request(app).get('/api/v1/docs/openapi.json');
    expect(doc.body.openapi).toBe('3.0.3');
    expect(doc.body.paths['/parcels'].post.requestBody.content['application/json'].schema.properties.sealNumber).toBeDefined();
    expect(doc.body.paths['/parcels/{id}/deliver'].post.description).toContain('COURIER');
    expect(doc.body.paths['/parcels/track/{code}'].get.security).toEqual([]);
    expect((await request(app).get('/api/v1/docs/')).text).toContain('swagger');
  });
  it('protects every route that is not public on purpose', () => {
    const open = listOperations().filter((o) => !o.login).map((o) => `${o.method} ${o.path}`).sort();
    expect(open).toEqual(
      [
        'get /agencies', 'get /agencies/{slug}', 'post /agencies/register',
        'get /booking/trips/search', 'get /booking/trips/{id}/seats',
        'get /hr/invites/{token}', 'post /hr/invites/{token}/accept',
        'get /parcels/track/{code}', 'post /payments/webhooks/notchpay',
        'post /auth/google', 'post /auth/login', 'post /auth/logout', 'post /auth/password/forgot', 'post /auth/password/reset', 'post /auth/register',
      ].sort(),
    );
  });
});

describe('Accounts', () => {
  const person = { fullName: 'New Customer', email: 'new@customer.cm', phone: '677000001', password: 'Password123' };
  it('creates a customer, never with another role', async () => {
    const r = await as(null).post('/auth/register', { ...person, role: 'PLATFORM_ADMIN' });
    expect(r.status).toBe(201);
    expect(r.body.data.user.role).toBe('CUSTOMER');
    expect(JSON.stringify(r.body)).not.toContain('passwordHash');
    expect(String(r.headers['set-cookie'])).toContain('HttpOnly');
    expect((await as(null).post('/auth/register', person)).status).toBe(409);
  });
  it('stores a bcrypt hash, never the password', async () => {
    const u = await prisma.user.findUniqueOrThrow({ where: { email: person.email } });
    expect(u.passwordHash).toMatch(/^\$2[aby]\$12\$/);
  });
  it('gives the same answer for an unknown email and a wrong password', async () => {
    const unknown = await as(null).post('/auth/login', { email: 'nobody@x.cm', password: 'whatever1' });
    const wrong = await as(null).post('/auth/login', { email: person.email, password: 'whatever1' });
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
    expect(await auditLine({ action: 'auth.login_failed', detail: person.email })).toBeTruthy();
  });
  it('slows down password guessing on one account, without touching the others', async () => {
    let last = 0;
    for (let i = 0; i < 22; i++) last = (await as(null).post('/auth/login', { email: 'target@x.cm', password: `guess${i}xx` })).status;
    expect(last).toBe(429);
    expect((await as(null).post('/auth/login', { email: person.email, password: person.password })).status).toBe(200);
  });
  it('refuses a forged session', async () => {
    const r = await request(app).get('/api/v1/auth/me').set('Cookie', 'tp_session=eyJhbGciOiJub25lIn0.eyJzdWIiOiJ4In0.');
    expect(r.status).toBe(401);
  });
  it('changes the password and ends the other sessions', async () => {
    const first = await as(null).post('/auth/login', { email: person.email, password: person.password });
    const cookie = String(first.headers['set-cookie'][0]).split(';')[0];
    const bad = await request(app).post('/api/v1/auth/password/change').set('Cookie', cookie).send({ currentPassword: 'nope', newPassword: 'Password456' });
    expect(bad.status).toBe(400);
    const ok = await request(app).post('/api/v1/auth/password/change').set('Cookie', cookie).send({ currentPassword: person.password, newPassword: 'Password456' });
    expect(ok.status).toBe(200);
    expect((await request(app).get('/api/v1/auth/me').set('Cookie', cookie)).status).toBe(401);
    expect(await auditLine({ action: 'auth.password_changed' })).toBeTruthy();
  });
  it('resets a forgotten password with the code, once, and says nothing about unknown emails', async () => {
    expect((await as(null).post('/auth/password/forgot', { email: 'nobody@x.cm' })).status).toBe(200);
    expect((await as(null).post('/auth/password/forgot', { email: person.email })).status).toBe(200);
    const { sha256 } = await import('../../src/lib/codes');
    await prisma.passwordReset.updateMany({ where: { usedAt: null }, data: { codeHash: sha256('123456') } }); // the code is only emailed
    const wrong = await as(null).post('/auth/password/reset', { email: person.email, code: '000000', password: 'Password789' });
    expect(wrong.status).toBe(400);
    expect((await as(null).post('/auth/password/reset', { email: person.email, code: '123456', password: 'Password789' })).status).toBe(200);
    expect((await as(null).post('/auth/password/reset', { email: person.email, code: '123456', password: 'Password000' })).status).toBe(400);
    expect((await as(null).post('/auth/login', { email: person.email, password: 'Password789' })).status).toBe(200);
  });
  it('logs out everywhere, and blocks a disabled account at once', async () => {
    const r = await as(null).post('/auth/login', { email: person.email, password: 'Password789' });
    const cookie = String(r.headers['set-cookie'][0]).split(';')[0];
    expect((await request(app).get('/api/v1/auth/me').set('Cookie', cookie)).body.data.masterAdmin).toBe(false);
    await request(app).post('/api/v1/auth/logout-all').set('Cookie', cookie);
    expect((await request(app).get('/api/v1/auth/me').set('Cookie', cookie)).status).toBe(401);
    await prisma.user.update({ where: { email: person.email }, data: { isActive: false } });
    expect((await as(null).post('/auth/login', { email: person.email, password: 'Password789' })).status).toBe(403);
    expect((await as(null).post('/auth/logout')).status).toBe(200);
    expect((await as(null).post('/auth/google', { idToken: 'x' })).status).toBe(501);
  });
});

describe('Agencies (tenants)', () => {
  const signup = {
    agency: { name: 'Étoile du Nord', headOffice: 'Garoua', phone: '677000010', email: 'contact@nord.cm' },
    owner: { fullName: 'Nord Owner', email: 'owner@nord.cm', phone: '677000011', password: PASSWORD },
  };
  let id: string;
  it('lists only approved agencies and exposes a public profile', async () => {
    const list = await as(null).get('/agencies?q=alpha&sort=name&page=1&limit=20');
    expect(list.status).toBe(200);
    expect(list.body.data.items[0]).toMatchObject({ slug: 'alpha', name: 'alpha Voyages' });
    expect(list.body.data.items[0]).not.toHaveProperty('phone');
    expect(list.body.data.items[0]).not.toHaveProperty('email');

    const profile = await as(null).get('/agencies/alpha');
    expect(profile.status).toBe(200);
    expect(profile.body.data).toMatchObject({ slug: 'alpha', branchCount: 2, busCount: 1 });
    expect(profile.body.data).not.toHaveProperty('phone');
    expect(profile.body.data).not.toHaveProperty('email');
    expect((await as(null).get('/agencies/not-a-real-agency')).status).toBe(404);
  });
  it('registers an agency that waits for verification', async () => {
    const r = await as(null).post('/agencies/register', signup);
    expect(r.status).toBe(201);
    expect(r.body.data.agency).toMatchObject({ slug: 'etoile-du-nord', status: 'PENDING' });
    id = r.body.data.agency.id;
    expect((await as(null).post('/agencies/register', signup)).status).toBe(409);
  });
  it('setup mode: prepares branches, documents and payout account, but works on nothing', async () => {
    const owner = as('owner@nord.cm');
    expect((await owner.post('/agencies/me/branches', { name: 'Centre', city: 'Garoua', address: 'Marché' })).status).toBe(201);
    expect((await owner.post('/agencies/me/branches', { name: 'Centre', city: 'Garoua', address: 'Marché' })).status).toBe(409);
    expect((await owner.get('/payouts/mine')).body.data.balance.available).toBe(0);
    expect((await owner.put('/agencies/me/payout-account', { name: 'Nord', phone: '690000000', channel: 'cm.mtn' })).status).toBe(400);
    expect((await owner.put('/agencies/me/payout-account', { name: 'Nord', phone: '670000000', channel: 'cm.mtn' })).status).toBe(200);
    expect((await owner.get('/parcels')).status).toBe(403);
    expect((await owner.get('/parcels/stats')).status).toBe(403);
    expect((await owner.post('/payouts/mine/withdraw', {})).status).toBe(403);
  });
  it('keeps documents private: the owner and the team only', async () => {
    const pdf = Buffer.from('%PDF-1.4 test');
    const { login } = await import('../world');
    const cookie = await login('owner@nord.cm');
    const up = await request(app).put('/api/v1/agencies/me/documents/RCCM').set('Cookie', cookie).set('Content-Type', 'application/pdf').send(pdf);
    expect(up.status).toBe(200);
    const fake = await request(app).put('/api/v1/agencies/me/documents/NIU').set('Cookie', cookie).set('Content-Type', 'application/pdf').send(Buffer.from('<html>'));
    expect(fake.status).toBe(400);
    const again = await request(app).put('/api/v1/agencies/me/documents/RCCM').set('Cookie', cookie).set('Content-Type', 'application/pdf').send(pdf);
    expect(again.status).toBe(200);
    expect((await as('owner@nord.cm').get('/agencies/me/documents')).body.data).toHaveLength(1);
    const path = `/agencies/documents/${up.body.data.id}/file`;
    expect((await as('owner@nord.cm').get(path)).status).toBe(200);
    expect((await as('team@transitpro.test').get(path)).status).toBe(200);
    expect((await as(a.email.owner).get(path)).status).toBe(404);
    expect((await as('customer@transitpro.test').get(path)).status).toBe(404);
    expect((await as(null).get(path)).status).toBe(401);
    expect((await as(a.email.agent).get('/agencies/me/documents')).status).toBe(403);
  });
  it('is verified by the TransitPro team only', async () => {
    expect((await as('owner@nord.cm').post(`/agencies/admin/${id}/approve`)).status).toBe(403);
    expect((await as('team@transitpro.test').get('/agencies/admin/pending')).body.data.map((p: { id: string }) => p.id)).toContain(id);
    expect((await as('team@transitpro.test').post(`/agencies/admin/${id}/reject`, { reason: 'RCCM not readable' })).status).toBe(200);
    expect((await as('team@transitpro.test').post(`/agencies/admin/${id}/reject`, { reason: 'RCCM not readable' })).status).toBe(400);
    expect((await as('owner@nord.cm').get('/agencies/me/branches')).status).toBe(200); // still in setup mode
    expect((await as('owner@nord.cm').post('/agencies/me/resubmit')).body.data.status).toBe('PENDING');
    expect((await as('owner@nord.cm').post('/agencies/me/resubmit')).status).toBe(400);
    expect((await as('team@transitpro.test').post(`/agencies/admin/${id}/approve`)).body.data.status).toBe('APPROVED');
    expect((await as('team@transitpro.test').post(`/agencies/admin/${id}/approve`)).status).toBe(400);
    const line = await auditLine({ action: 'agency.approve', entityId: id });
    expect(line).toMatchObject({ actorName: 'Team Member', agencyId: id });
    expect((await as('owner@nord.cm').get('/parcels')).status).toBe(200);
  });
  it('suspends and reactivates: the staff is blocked at once', async () => {
    const team = as('team@transitpro.test');
    expect((await team.post(`/agencies/admin/${id}/reactivate`)).status).toBe(400);
    expect((await team.post(`/agencies/admin/${id}/suspend`, { reason: 'Unpaid parcels' })).status).toBe(200);
    expect((await team.post(`/agencies/admin/${id}/suspend`, { reason: 'Unpaid parcels' })).status).toBe(400);
    expect((await as('owner@nord.cm').get('/parcels')).status).toBe(403);
    expect((await as('owner@nord.cm').get('/agencies/me/branches')).status).toBe(403);
    expect((await team.post(`/agencies/admin/${id}/reactivate`)).status).toBe(200);
    for (const what of ['approve', 'reactivate']) expect((await team.post(`/agencies/admin/unknown/${what}`)).status).toBe(404);
    for (const what of ['suspend', 'reject']) expect((await team.post(`/agencies/admin/unknown/${what}`, { reason: 'unknown one' })).status).toBe(404);
  });
  it('the team adds a client agency; its owner chooses a password by email', async () => {
    const body = {
      agency: { name: 'Savane', headOffice: 'Maroua', phone: '677000020', email: 'contact@savane.cm' },
      owner: { fullName: 'Savane Owner', email: 'owner@savane.cm', phone: '677000021' },
      branches: [{ name: 'Domayo', city: 'Maroua', address: 'Rond-point' }],
    };
    expect((await as(a.email.owner).post('/agencies/admin', body)).status).toBe(403);
    const r = await as('team@transitpro.test').post('/agencies/admin', body);
    expect(r.status).toBe(201);
    expect(r.body.data.status).toBe('APPROVED');
    expect((await as('team@transitpro.test').post('/agencies/admin', body)).status).toBe(409);
    expect((await as(null).post('/auth/login', { email: 'owner@savane.cm', password: PASSWORD })).status).toBe(401);
    await as(null).post('/auth/password/forgot', { email: 'owner@savane.cm' });
    const { sha256 } = await import('../../src/lib/codes');
    await prisma.passwordReset.updateMany({ where: { usedAt: null }, data: { codeHash: sha256('123456') } });
    expect((await as(null).post('/auth/password/reset', { email: 'owner@savane.cm', code: '123456', password: PASSWORD })).status).toBe(200);
    expect((await as('owner@savane.cm').get('/agencies/me/branches')).body.data).toHaveLength(1);
  });
  it('team screens: overview, list, search, detail', async () => {
    const team = as('team@transitpro.test');
    expect((await team.get('/agencies/admin/overview')).body.data.agencies.approved).toBeGreaterThanOrEqual(4);
    expect((await team.get('/agencies/admin/list?q=nord&status=APPROVED')).body.data.total).toBe(1);
    expect((await team.get('/agencies/admin/list?badge=active')).body.data.total).toBe(0);
    expect((await team.get('/agencies/admin/list?badge=none&q=alpha')).body.data.total).toBe(1);
    expect((await team.get(`/agencies/admin/${id}`)).body.data.owner.email).toBe('owner@nord.cm');
    expect((await team.get('/agencies/admin/unknown')).status).toBe(404);
    expect((await as(a.email.owner).get('/agencies/admin/list')).status).toBe(403);
  });
});

describe('Audit log', () => {
  it('cannot be changed or deleted, even in the database', async () => {
    const line = await prisma.auditLog.findFirstOrThrow();
    await expect(prisma.auditLog.update({ where: { id: line.id }, data: { action: 'x' } })).rejects.toThrow();
    await expect(prisma.auditLog.delete({ where: { id: line.id } })).rejects.toThrow();
  });
  it('is read by the team, and by an owner for their own agency only', async () => {
    const all = await as('team@transitpro.test').get('/audit/admin?action=agency&limit=100');
    expect(all.body.data.items.length).toBeGreaterThan(5);
    const own = await as('owner@nord.cm').get('/audit/mine?limit=100');
    const nord = (await prisma.agency.findUniqueOrThrow({ where: { slug: 'etoile-du-nord' } })).id;
    expect(own.body.data.items.length).toBeGreaterThan(0);
    expect(own.body.data.items.every((l: { agencyId: string }) => l.agencyId === nord)).toBe(true);
    expect((await as('owner@nord.cm').get('/audit/admin')).status).toBe(403);
    expect((await as(a.email.agent).get('/audit/mine')).status).toBe(403);
    expect((await as('team@transitpro.test').get('/audit/admin?q=owner@nord.cm')).status).toBe(200);
  });
});
