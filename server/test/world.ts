import bcrypt from 'bcryptjs';
import request from 'supertest';
import type { Role } from '@prisma/client';
import { app } from '../src/app';
import { prisma } from '../src/lib/prisma';

// A small world for the API tests: two agencies (tenants) with the same roles, and the TransitPro team.
export const PASSWORD = 'Password123';

export async function emptyDatabase() {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} CASCADE`);
}

type Staff = Record<'owner' | 'manager' | 'agent' | 'driver' | 'courier' | 'destAgent' | 'destManager' | 'accountant', string>;
export interface AgencyWorld {
  id: string;
  origin: string; // branch id
  destination: string;
  tripId: string;
  courierEmployeeId: string;
  email: Staff;
}

async function agency(slug: string, plate: string): Promise<AgencyWorld> {
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const a = await prisma.agency.create({
    data: { name: `${slug} Voyages`, slug, status: 'APPROVED', verifiedAt: new Date(), headOffice: 'Douala', phone: '+237600000000', email: `contact@${slug}.test` },
  });
  const origin = await prisma.branch.create({ data: { agencyId: a.id, name: 'Akwa', city: 'Douala', address: 'Boulevard' } });
  const destination = await prisma.branch.create({ data: { agencyId: a.id, name: 'Mvan', city: 'Yaoundé', address: 'Gare' } });
  const email = {} as Staff;
  const employee = {} as Staff;
  const make = async (key: keyof Staff, role: Role, branchId: string | null) => {
    email[key] = `${key.toLowerCase()}@${slug}.test`;
    const u = await prisma.user.create({
      data: { email: email[key], fullName: `${key} ${slug}`, role, passwordHash, agencyId: a.id, employee: { create: { agencyId: a.id, branchId, jobTitle: key } } },
      include: { employee: true },
    });
    employee[key] = u.employee!.id;
  };
  await make('owner', 'AGENCY_OWNER', null);
  await make('manager', 'BRANCH_MANAGER', origin.id);
  await make('agent', 'COUNTER_AGENT', origin.id);
  await make('driver', 'DRIVER', origin.id);
  await make('courier', 'COURIER', destination.id);
  await make('destAgent', 'COUNTER_AGENT', destination.id);
  await make('destManager', 'BRANCH_MANAGER', destination.id);
  await make('accountant', 'ACCOUNTANT', origin.id);
  const route = await prisma.route.create({ data: { agencyId: a.id, originCity: 'Douala', destinationCity: 'Yaoundé', durationMinutes: 240, basePrice: 6000 } });
  const bus = await prisma.bus.create({ data: { agencyId: a.id, plateNumber: plate, model: 'Coaster', capacity: 30 } });
  const trip = await prisma.trip.create({
    data: { agencyId: a.id, routeId: route.id, busId: bus.id, driverId: employee.driver, originBranchId: origin.id, destinationBranchId: destination.id, departureAt: new Date(Date.now() + 3600_000), arrivalEta: new Date(Date.now() + 5 * 3600_000), price: 6000 },
  });
  return { id: a.id, origin: origin.id, destination: destination.id, tripId: trip.id, courierEmployeeId: employee.courier, email };
}

export async function buildWorld() {
  await emptyDatabase();
  cookies.clear();
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  await prisma.user.create({ data: { email: 'master@transitpro.test', fullName: 'Master Admin', role: 'PLATFORM_ADMIN', isMasterAdmin: true, passwordHash } });
  await prisma.user.create({ data: { email: 'team@transitpro.test', fullName: 'Team Member', role: 'PLATFORM_ADMIN', passwordHash } });
  await prisma.user.create({ data: { email: 'customer@transitpro.test', fullName: 'Marie Ekane', role: 'CUSTOMER', passwordHash } });
  return { a: await agency('alpha', 'LT-001-AA'), b: await agency('beta', 'LT-002-BB') };
}

const cookies = new Map<string, string>();
export async function login(email: string): Promise<string> {
  const known = cookies.get(email);
  if (known) return known;
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  if (res.status !== 200) throw new Error(`Login ${email}: ${res.status}`);
  const cookie = String(res.headers['set-cookie'][0]).split(';')[0];
  cookies.set(email, cookie);
  return cookie;
}

// as('agent@alpha.test').post('/parcels', {...})
export function as(email: string | null) {
  const call = async (method: 'get' | 'post' | 'put' | 'patch', path: string, body?: object) => {
    const r = request(app)[method](`/api/v1${path}`);
    if (email) r.set('Cookie', await login(email));
    return body === undefined ? r : r.send(body);
  };
  return {
    get: (path: string) => call('get', path),
    post: (path: string, body?: object) => call('post', path, body),
    put: (path: string, body?: object) => call('put', path, body),
    patch: (path: string, body?: object) => call('patch', path, body),
  };
}

let seal = 0;
export const parcelBody = (w: AgencyWorld, over: object = {}) => ({
  destinationBranchId: w.destination,
  senderName: 'Paul Sender',
  senderPhone: '670000000',
  receiverName: 'Marie Receiver',
  receiverPhone: '690000000',
  declaredContents: 'Phone and clothes',
  declaredValue: 60000,
  weightKg: 4.2,
  sealNumber: `SEAL-${++seal}`,
  photoUrls: ['https://example.com/photo.jpg'],
  paymentMethod: 'CASH',
  ...over,
});

// Registers a parcel and brings it to the destination branch
export async function arrivedParcel(w: AgencyWorld, over: object = {}) {
  const reg = await as(w.email.agent).post('/parcels', parcelBody(w, over));
  if (reg.status !== 201) throw new Error(JSON.stringify(reg.body));
  const code: string = reg.body.data.parcel.trackingCode;
  await as(w.email.agent).post(`/parcels/${code}/scan`, { type: 'LOADED', tripId: w.tripId });
  await as(w.email.driver).post(`/parcels/${code}/scan`, { type: 'DEPARTED' });
  const arrived = await as(w.email.destAgent).post(`/parcels/${code}/scan`, { type: 'ARRIVED', weightKg: 4.2 });
  if (arrived.body.data?.status !== 'ARRIVED') throw new Error(JSON.stringify(arrived.body));
  return { code, otp: reg.body.data.deliveryCode as string };
}

// The audit log is written after the answer: wait for the line
export async function auditLine(where: object) {
  for (let i = 0; i < 40; i++) {
    const line = await prisma.auditLog.findFirst({ where, orderBy: { at: 'desc' } });
    if (line) return line;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}
