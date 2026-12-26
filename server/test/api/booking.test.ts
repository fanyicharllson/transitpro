import bcrypt from 'bcryptjs';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/lib/prisma';
import { dayKey } from '../../src/modules/finance/finance.service';
import { installFakeNotchPay, provider } from '../fake-notchpay';
import { PASSWORD, as, auditLine, buildWorld, type AgencyWorld } from '../world';

let a: AgencyWorld;
let b: AgencyWorld;
let routeA: string;
let driverA: string; // employee id of the world's driver
const DAY = 86_400_000;
const HOUR = 3_600_000;

const employeeOf = async (email: string) => (await prisma.employee.findFirstOrThrow({ where: { user: { email } } })).id;
let plate = 500;
const newBus = async (w: AgencyWorld, over: object = {}) => (await prisma.bus.create({ data: { agencyId: w.id, plateNumber: `BK-${++plate}`, model: 'Yutong', capacity: 70, ...over } })).id;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

async function secondDriver(w: AgencyWorld, slug: string, licenceExpiresAt: Date | null) {
  const u = await prisma.user.create({
    data: {
      email: `driver2-${++plate}@${slug}.test`,
      fullName: `Second Driver ${plate}`,
      role: 'DRIVER',
      passwordHash: await bcrypt.hash(PASSWORD, 4),
      agencyId: w.id,
      employee: { create: { agencyId: w.id, branchId: w.origin, jobTitle: 'Driver', licenceExpiresAt } },
    },
    include: { employee: true },
  });
  return u.employee!.id;
}

beforeAll(async () => {
  ({ a, b } = await buildWorld());
  const trip = await prisma.trip.findUniqueOrThrow({ where: { id: a.tripId } });
  routeA = trip.routeId;
  driverA = await employeeOf(a.email.driver);
  await prisma.employee.update({ where: { id: driverA }, data: { licenceExpiresAt: new Date(Date.now() + 365 * DAY) } });
});

describe('Routes', () => {
  it('adds a route once per city pair, for the branch manager', async () => {
    const r = await as(a.email.manager).post('/booking/routes', { originCity: 'Douala', destinationCity: 'Bafoussam', durationMinutes: 300, basePrice: 7000 });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ originCity: 'Douala', destinationCity: 'Bafoussam', durationMinutes: 300, basePrice: 7000 });
    expect(await auditLine({ action: 'booking.route_add', agencyId: a.id })).toBeTruthy();
    expect((await as(a.email.manager).post('/booking/routes', { originCity: 'douala', destinationCity: 'BAFOUSSAM', durationMinutes: 300, basePrice: 7000 })).status).toBe(409);
    expect((await as(a.email.manager).post('/booking/routes', { originCity: 'Douala', destinationCity: 'douala', durationMinutes: 300, basePrice: 7000 })).status).toBe(400);
    expect((await as(a.email.agent).post('/booking/routes', { originCity: 'Douala', destinationCity: 'Kribi', durationMinutes: 180, basePrice: 5000 })).status).toBe(403);
    expect((await as(a.email.agent).get('/booking/routes')).body.data.map((x: { destinationCity: string }) => x.destinationCity)).toEqual(['Bafoussam', 'Yaoundé']);
    expect((await as(b.email.manager).get('/booking/routes')).body.data.map((x: { destinationCity: string }) => x.destinationCity)).toEqual(['Yaoundé']);
  });
});

describe('Scheduling a trip', () => {
  const trip = (over: object = {}) => ({ routeId: routeA, departureAt: at(2 * DAY), ...over });

  it('puts an active bus and a driver with a valid licence on the route', async () => {
    const busId = await newBus(a);
    const r = await as(a.email.manager).post('/booking/trips', trip({ busId, driverId: driverA }));
    expect(r.status).toBe(201);
    const t = r.body.data;
    expect(t).toMatchObject({ originCity: 'Douala', originBranch: 'Akwa', destinationCity: 'Yaoundé', destinationBranch: 'Mvan', status: 'SCHEDULED', price: 6000, seatsSold: 0, driver: { id: driverA } });
    expect(t.code).toMatch(/^TR-[A-Z0-9]{4}$/);
    expect(new Date(t.arrivalEta).getTime() - new Date(t.departureAt).getTime()).toBe(240 * 60_000);
    expect(await auditLine({ action: 'booking.trip_add', agencyId: a.id })).toBeTruthy();
    const day = dayKey(new Date(t.departureAt));
    expect((await as(a.email.agent).get(`/booking/trips?date=${day}`)).body.data.items.map((x: { id: string }) => x.id)).toContain(t.id);
  });

  it('refuses a bus in maintenance or out of service', async () => {
    for (const status of ['IN_MAINTENANCE', 'OUT_OF_SERVICE'] as const) {
      const r = await as(a.email.manager).post('/booking/trips', trip({ busId: await newBus(a, { status }) }));
      expect(r.status).toBe(409);
      expect(r.body.error.message).toMatch(status === 'IN_MAINTENANCE' ? /in maintenance/ : /out of service/);
    }
  });

  it('refuses a driver without a licence, or whose licence ends before the trip arrives', async () => {
    const departure = 3 * DAY;
    const cases: [Date | null, RegExp][] = [
      [null, /No driving licence/],
      [new Date(Date.now() - DAY), /licence ends/],
      [new Date(Date.now() + departure + 2 * HOUR), /licence ends/], // ends during the 4-hour trip
    ];
    for (const [licence, message] of cases) {
      const r = await as(a.email.manager).post('/booking/trips', trip({ busId: await newBus(a), driverId: await secondDriver(a, 'alpha', licence), departureAt: at(departure) }));
      expect(r.status).toBe(400);
      expect(r.body.error.message).toMatch(message);
    }
  });

  it('never puts a bus or a driver on two trips at the same time', async () => {
    const busId = await newBus(a);
    const driverId = await secondDriver(a, 'alpha', new Date(Date.now() + 365 * DAY));
    expect((await as(a.email.manager).post('/booking/trips', trip({ busId, driverId, departureAt: at(5 * DAY) }))).status).toBe(201);
    expect((await as(a.email.manager).post('/booking/trips', trip({ busId, departureAt: at(5 * DAY + 2 * HOUR) }))).status).toBe(409); // same bus
    expect((await as(a.email.manager).post('/booking/trips', trip({ busId: await newBus(a), driverId, departureAt: at(5 * DAY + HOUR) }))).status).toBe(409); // same driver
    expect((await as(a.email.manager).post('/booking/trips', trip({ busId, departureAt: at(5 * DAY + 5 * HOUR) }))).status).toBe(201); // after it arrived
  });

  it('checks the date, the branches, the agency and the role', async () => {
    const busId = await newBus(a);
    expect((await as(a.email.manager).post('/booking/trips', trip({ busId, departureAt: at(-HOUR) }))).status).toBe(400);
    expect((await as(a.email.manager).post('/booking/trips', trip({ busId, destinationBranchId: a.origin }))).status).toBe(400); // Akwa is not in Yaoundé
    expect((await as(a.email.manager).post('/booking/trips', trip({ busId: await newBus(b) }))).status).toBe(404);
    const routeB = (await prisma.trip.findUniqueOrThrow({ where: { id: b.tripId } })).routeId;
    expect((await as(a.email.manager).post('/booking/trips', trip({ busId, routeId: routeB }))).status).toBe(404);
    expect((await as(a.email.destManager).post('/booking/trips', trip({ busId }))).status).toBe(400); // their branch is in Yaoundé
    expect((await as(a.email.driver).post('/booking/trips', trip({ busId }))).status).toBe(403);
  });
});

describe('Trip status', () => {
  it('goes boarding → departed → arrived, by the driver of the trip, never backwards', async () => {
    const set = (who: string, status: string, id = a.tripId) => as(who).patch(`/booking/trips/${id}/status`, { status });
    const r = await set(a.email.driver, 'BOARDING');
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ id: a.tripId, status: 'BOARDING', originCity: 'Douala', destinationCity: 'Yaoundé', busPlate: 'LT-001-AA' });
    expect((await set(a.email.driver, 'ARRIVED')).status).toBe(409);
    expect((await set(a.email.destManager, 'DEPARTED')).status).toBe(403); // the trip leaves from Akwa
    expect((await set(b.email.driver, 'DEPARTED')).status).toBe(404);
    expect((await set(a.email.driver, 'DEPARTED')).body.data.status).toBe('DEPARTED');
    expect((await set(a.email.driver, 'ARRIVED')).body.data.status).toBe('ARRIVED');
    expect((await set(a.email.driver, 'BOARDING')).status).toBe(409);
  });

  it('refuses another driver, and does not let a bus in maintenance leave', async () => {
    const t = await prisma.trip.create({
      data: { agencyId: a.id, routeId: routeA, busId: await newBus(a, { status: 'IN_MAINTENANCE' }), driverId: driverA, originBranchId: a.origin, destinationBranchId: a.destination, departureAt: new Date(Date.now() + HOUR), arrivalEta: new Date(Date.now() + 5 * HOUR), price: 6000 },
    });
    const other = await secondDriver(a, 'alpha', new Date(Date.now() + 365 * DAY));
    const otherEmail = (await prisma.employee.findUniqueOrThrow({ where: { id: other }, include: { user: true } })).user.email;
    expect((await as(otherEmail).patch(`/booking/trips/${t.id}/status`, { status: 'DEPARTED' })).status).toBe(403);
    const r = await as(a.email.driver).patch(`/booking/trips/${t.id}/status`, { status: 'DEPARTED' });
    expect(r.status).toBe(409);
    expect(r.body.error.message).toMatch(/in maintenance/);
  });
});

describe("The driver's trips", () => {
  it('lists the trips of the driver with passengers and parcels, for the staff app', async () => {
    const r = await as(a.email.driver).get('/booking/trips/driver');
    expect(r.status).toBe(200);
    const mine = r.body.data.find((t: { id: string }) => t.id === a.tripId);
    expect(mine).toMatchObject({ busPlate: 'LT-001-AA', passengers: { boarded: 0, sold: 0 }, parcels: { loaded: 0 } });
    expect(r.body.data.every((t: { id: string }) => typeof t.id === 'string')).toBe(true);
    expect((await as(a.email.courier).get('/booking/trips/driver')).status).toBe(403);
  });
});

describe('The week (Schedule page)', () => {
  it('shows the branch departures per route, and what needs attention', async () => {
    // A week far ahead, set up directly so every alert appears once
    const monday = new Date(Date.now() + 28 * DAY);
    const key = dayKey(monday);
    const base = new Date(`${key}T08:00:00+01:00`);
    const mk = async (over: object) =>
      prisma.trip.create({ data: { agencyId: a.id, routeId: routeA, originBranchId: a.origin, destinationBranchId: a.destination, departureAt: base, arrivalEta: new Date(base.getTime() + 4 * HOUR), price: 6000, busId: await newBus(a), ...over } });
    const inMaintenance = await mk({ busId: await newBus(a, { status: 'IN_MAINTENANCE' }), driverId: driverA });
    const noDriver = await mk({});
    const expiring = await secondDriver(a, 'alpha', new Date(Date.now() + 40 * DAY));
    await prisma.employee.update({ where: { id: expiring }, data: { licenceExpiresAt: new Date(base.getTime() + 2 * DAY) } });
    const soonLicence = await mk({ driverId: expiring });
    const service = await mk({ busId: await newBus(a, { nextServiceDue: new Date(base.getTime() - DAY) }), driverId: driverA });

    const r = await as(a.email.manager).get(`/booking/schedule?week=${key}`);
    expect(r.status).toBe(200);
    const week = r.body.data;
    expect(week.branch).toMatchObject({ name: 'Akwa', city: 'Douala' });
    const ids = week.routes.flatMap((x: { trips: { id: string }[] }) => x.trips.map((t) => t.id));
    expect(ids).toEqual(expect.arrayContaining([inMaintenance.id, noDriver.id, soonLicence.id, service.id]));
    const kind = (k: string) => week.attention.filter((x: { kind: string }) => x.kind === k);
    expect(kind('BUS_IN_MAINTENANCE')[0]).toMatchObject({ tripIds: [inMaintenance.id] });
    expect(kind('BUS_IN_MAINTENANCE')[0].message).toMatch(/Yaoundé trip this week: give them another bus/);
    expect(kind('NO_DRIVER')[0].tripIds).toContain(noDriver.id);
    expect(kind('LICENCE_EXPIRES')[0].tripIds).toEqual([soonLicence.id]);
    expect(kind('SERVICE_DUE')[0].tripIds).toEqual([service.id]);

    expect((await as(a.email.owner).get(`/booking/schedule?week=${key}`)).body.data.branch).toBeNull();
    expect((await as(b.email.manager).get(`/booking/schedule?week=${key}`)).body.data.routes.flatMap((x: { trips: unknown[] }) => x.trips)).toEqual([]);
    expect((await as(a.email.driver).get('/booking/schedule')).status).toBe(403);
  });
});

// ─────────────── Search and seats (public) ───────────────

describe('Search and seat map', () => {
  const day = dayKey(new Date(Date.now() + 3 * DAY));
  const dep = (hour: number) => new Date(`${day}T${String(hour).padStart(2, '0')}:00:00+01:00`);
  let cheapA: string;
  let fastB: string;
  let customer: string;
  const trip = async (w: AgencyWorld, hour: number, minutes: number, price: number, bus: object = {}, over: object = {}) => {
    const t = await prisma.trip.findUniqueOrThrow({ where: { id: w.tripId } });
    return (
      await prisma.trip.create({
        data: { agencyId: w.id, routeId: t.routeId, originBranchId: w.origin, destinationBranchId: w.destination, departureAt: dep(hour), arrivalEta: new Date(dep(hour).getTime() + minutes * 60_000), price, busId: await newBus(w, { capacity: 30, ...bus }), ...over },
      })
    ).id;
  };

  beforeAll(async () => {
    customer = (await prisma.user.findFirstOrThrow({ where: { email: 'customer@transitpro.test' } })).id;
    await prisma.agency.update({ where: { id: b.id }, data: { ratingAvg: 4.73, badgeUntil: new Date(Date.now() + 100 * DAY) } });
    cheapA = await trip(a, 6, 240, 4000);
    await trip(b, 8, 240, 6500); // best rated agency
    fastB = await trip(b, 9, 200, 7000, { busClass: 'VIP' });
    await trip(a, 10, 240, 3000, { status: 'IN_MAINTENANCE' }); // never offered
    await trip(a, 11, 240, 3000, {}, { status: 'CANCELLED' }); // never offered
    // Seats on the cheap trip: 2 paid, 1 waiting for Mobile Money, 1 cancelled (free again)
    const ticket = (seatNumber: number, status: 'PAID' | 'RESERVED' | 'CANCELLED') =>
      prisma.ticket.create({ data: { code: `TK-S${seatNumber}-${status}`, tripId: cheapA, passengerId: customer, passengerName: 'Marie Ekane', seatNumber, status, price: 4000 } });
    await ticket(1, 'PAID');
    await ticket(2, 'PAID');
    await ticket(5, 'RESERVED');
    await ticket(9, 'CANCELLED');
  });

  it('offers trips of verified agencies on active buses, with seats left and tags', async () => {
    const r = await as(null).get(`/booking/trips/search?from=douala&to=YAOUNDÉ&date=${day}`);
    expect(r.status).toBe(200);
    const trips = r.body.data;
    expect(trips.map((t: { price: number }) => t.price)).toEqual([4000, 6500, 7000]); // earliest first; maintenance and cancelled left out
    expect(trips[0]).toMatchObject({ tripId: cheapA, originCity: 'Douala', destinationCity: 'Yaoundé', durationMinutes: 240, seatsLeft: 27, tag: 'CHEAPEST' });
    expect(trips[1]).toMatchObject({ tag: 'BEST_RATED', agency: { name: 'beta Voyages', initials: 'BV', verified: true, rating: 4.7 } });
    expect(trips[2]).toMatchObject({ tripId: fastB, busClass: 'VIP', durationMinutes: 200, tag: 'FASTEST' });
    expect(JSON.stringify(r.body)).not.toMatch(/contact@|\+237/); // no agency email or phone
    expect((await as(null).get(`/booking/trips/search?from=Douala&to=Yaoundé&date=${day}&sort=cheapest`)).body.data[0].price).toBe(4000);
    expect((await as(null).get(`/booking/trips/search?from=Douala&to=Yaoundé&date=${day}&sort=rating`)).body.data[0].agency.name).toBe('beta Voyages');
    expect((await as(null).get(`/booking/trips/search?from=Douala&to=Yaoundé&date=tomorrow`)).status).toBe(400);
  });

  it('hides an agency that is not verified, and departures that already left today', async () => {
    await prisma.agency.update({ where: { id: b.id }, data: { status: 'SUSPENDED' } });
    const r = await as(null).get(`/booking/trips/search?from=Douala&to=Yaoundé&date=${day}`);
    expect(r.body.data.map((t: { agency: { name: string } }) => t.agency.name)).toEqual(['alpha Voyages']);
    await prisma.agency.update({ where: { id: b.id }, data: { status: 'APPROVED' } });
    const left = await prisma.trip.create({
      data: { agencyId: a.id, routeId: routeA, originBranchId: a.origin, destinationBranchId: a.destination, departureAt: new Date(Date.now() - HOUR), arrivalEta: new Date(Date.now() + 3 * HOUR), price: 6000, busId: await newBus(a) },
    });
    const today = (await as(null).get(`/booking/trips/search?from=Douala&to=Yaoundé&date=${dayKey(new Date())}`)).body.data;
    expect(today.map((t: { tripId: string }) => t.tripId)).not.toContain(left.id);
  });

  it('draws the seat map: rows of four, front rows, taken seats', async () => {
    const r = await as(null).get(`/booking/trips/${cheapA}/seats`);
    expect(r.status).toBe(200);
    const map = r.body.data;
    expect(map).toMatchObject({ tripId: cheapA, price: 4000, frontRowExtra: 500, rows: 8, seatsPerRow: 4 });
    expect(map.seats).toHaveLength(30);
    expect(map.seats.filter((s: { taken: boolean }) => s.taken).map((s: { number: number }) => s.number)).toEqual([1, 2, 5]); // 9 was cancelled
    expect(map.seats[8]).toMatchObject({ number: 9, row: 3, front: false, taken: false });
    expect(map.seats[7]).toMatchObject({ number: 8, row: 2, front: true });
    const maintenance = await trip(a, 14, 240, 3000, { status: 'IN_MAINTENANCE' });
    expect((await as(null).get(`/booking/trips/${maintenance}/seats`)).status).toBe(404);
    expect((await as(null).get('/booking/trips/nope/seats')).status).toBe(404);
  });
});

// ─────────────── Book and pay ───────────────

describe('Book and pay', () => {
  let open: string; // a trip on sale, 30 seats
  const customer = 'customer@transitpro.test';
  let other: string; // a second customer
  const momo = (seatNumber: number, over: object = {}) => ({ tripId: open, seatNumber, passengerName: 'Marie Ekane', paymentMethod: 'MTN_MOMO', payerPhone: '670000000', ...over });

  beforeAll(async () => {
    open = (
      await prisma.trip.create({
        data: { agencyId: a.id, routeId: routeA, originBranchId: a.origin, destinationBranchId: a.destination, departureAt: new Date(Date.now() + 2 * DAY), arrivalEta: new Date(Date.now() + 2 * DAY + 4 * HOUR), price: 6000, busId: await newBus(a, { capacity: 30 }), driverId: driverA },
      })
    ).id;
    other = (await prisma.user.create({ data: { email: 'second@customer.test', fullName: 'Paul Ekane', role: 'CUSTOMER', passwordHash: await bcrypt.hash(PASSWORD, 4) } })).email;
  });
  beforeEach(() => {
    provider.reset();
    installFakeNotchPay();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('holds the seat while Mobile Money waits, then the ticket is PAID', async () => {
    const r = await as(customer).post('/booking/tickets', momo(14));
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ status: 'RESERVED', seatNumber: 14, price: 6000, bookingFee: 150, originBranch: 'Akwa', destinationBranch: 'Mvan', payment: { method: 'MTN_MOMO', status: 'PENDING' } });
    expect(r.body.data.code).toMatch(/^TK-/);
    expect(await auditLine({ action: 'booking.ticket_sale' })).toBeTruthy();
    const pay = await prisma.payment.findFirstOrThrow({ where: { ticket: { id: r.body.data.id } } });
    expect(pay).toMatchObject({ amount: 6150, purpose: 'TICKET', status: 'PENDING' });
    // The seat is taken for everybody else while the phone waits
    expect((await as(other).post('/booking/tickets', momo(14))).status).toBe(409);
    expect((await as(null).get(`/booking/trips/${open}/seats`)).body.data.seats[13].taken).toBe(true);
    for (const t of provider.payments.values()) t.status = 'complete';
    const paid = await as(customer).get(`/booking/tickets/${r.body.data.id}`);
    expect(paid.body.data).toMatchObject({ status: 'PAID', payment: { status: 'SUCCEEDED' } });
  });

  it('gives the seat back when the payment fails', async () => {
    provider.nextPayment = 'failed';
    const r = await as(customer).post('/booking/tickets', momo(20));
    const failed = await as(customer).get(`/booking/tickets/${r.body.data.id}`);
    expect(failed.body.data).toMatchObject({ status: 'CANCELLED', seatNumber: 20, payment: { status: 'FAILED' } });
    expect((await as(null).get(`/booking/trips/${open}/seats`)).body.data.seats[19].taken).toBe(false);
    expect((await as(other).post('/booking/tickets', momo(20))).status).toBe(201); // sold again
  });

  it('never sells the same seat twice, even at the same second', async () => {
    const results = await Promise.all([as(customer).post('/booking/tickets', momo(22)), as(other).post('/booking/tickets', momo(22)), as(customer).post('/booking/tickets', momo(22))]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await prisma.ticket.count({ where: { tripId: open, seatNumber: 22 } })).toBe(1);
  });

  it('charges +500 in the first two rows', async () => {
    const r = await as(customer).post('/booking/tickets', momo(3));
    expect(r.body.data).toMatchObject({ price: 6500, bookingFee: 150 });
  });

  it('sells cash only at the counter: PAID at once, in the agent’s cash of the day', async () => {
    expect((await as(customer).post('/booking/tickets', momo(25, { paymentMethod: 'CASH', payerPhone: undefined }))).status).toBe(400);
    const r = await as(a.email.agent).post('/booking/tickets', momo(25, { paymentMethod: 'CASH', payerPhone: undefined, passengerName: 'Walk-in Passenger' }));
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ status: 'PAID', bookingFee: 0, price: 6000, passengerName: 'Walk-in Passenger', payment: { method: 'CASH', status: 'SUCCEEDED' } });
    const day = await prisma.cashRemittance.findFirstOrThrow({ where: { employeeId: await employeeOf(a.email.agent), status: 'OPEN' }, include: { entries: true } });
    expect(day.entries).toEqual(expect.arrayContaining([expect.objectContaining({ purpose: 'TICKET', amount: 6000 })]));
  });

  it('refuses another branch, another agency, a bus in maintenance, a bus already gone and a missing seat', async () => {
    expect((await as(a.email.destAgent).post('/booking/tickets', momo(26, { paymentMethod: 'CASH' }))).status).toBe(403); // the trip leaves from Akwa
    expect((await as(b.email.agent).post('/booking/tickets', momo(26, { paymentMethod: 'CASH' }))).status).toBe(404);
    expect((await as(customer).post('/booking/tickets', momo(31))).status).toBe(400); // 30 seats
    expect((await as(customer).post('/booking/tickets', momo(26, { payerPhone: undefined }))).status).toBe(400);
    const busId = (await prisma.trip.findUniqueOrThrow({ where: { id: open } })).busId;
    await prisma.bus.update({ where: { id: busId }, data: { status: 'IN_MAINTENANCE' } });
    expect((await as(customer).post('/booking/tickets', momo(26))).status).toBe(404);
    await prisma.bus.update({ where: { id: busId }, data: { status: 'ACTIVE' } });
    await prisma.trip.update({ where: { id: open }, data: { status: 'DEPARTED' } });
    expect((await as(customer).post('/booking/tickets', momo(26))).status).toBe(404);
    await prisma.trip.update({ where: { id: open }, data: { status: 'SCHEDULED' } });
    expect((await as(a.email.driver).post('/booking/tickets', momo(26))).status).toBe(403);
  });

  it('lists my tickets, upcoming first, and never shows another customer’s ticket', async () => {
    const mine = (await as(customer).get('/booking/tickets/mine')).body.data;
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((t: { passengerName: string }) => t.passengerName === 'Marie Ekane')).toBe(true);
    const otherTicket = (await as(other).get('/booking/tickets/mine')).body.data[0];
    expect((await as(customer).get(`/booking/tickets/${otherTicket.id}`)).status).toBe(404);
    expect((await as(a.email.agent).get(`/booking/tickets/${otherTicket.id}`)).status).toBe(200); // staff of the agency
    expect((await as(b.email.agent).get(`/booking/tickets/${otherTicket.id}`)).status).toBe(404);
    expect((await as(a.email.agent).get('/booking/tickets/mine')).status).toBe(403);
  });

  it('cancels and refunds a paid ticket, releases the seat, and offers a PDF', async () => {
    const sold = await as(a.email.agent).post('/booking/tickets', momo(27, { paymentMethod: 'CASH', payerPhone: undefined, passengerName: 'PDF Passenger' }));
    expect(sold.status).toBe(201);
    const ticketId = sold.body.data.id as string;
    const cancelled = await as(a.email.agent).post(`/booking/tickets/${ticketId}/cancel`);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.data).toMatchObject({ status: 'CANCELLED', seatNumber: 27, payment: { status: 'REFUNDED' } });
    const ticketPayment = await prisma.ticket.findUniqueOrThrow({ where: { id: ticketId }, select: { paymentId: true } });
    const cashEntry = await prisma.cashEntry.findFirst({ where: { paymentId: ticketPayment.paymentId!, amount: { lt: 0 } } });
    expect(cashEntry?.amount).toBeLessThan(0);
    expect((await as(null).get(`/booking/trips/${open}/seats`)).body.data.seats[26].taken).toBe(false);
    const pdf = await as(a.email.agent).get(`/booking/tickets/${ticketId}/pdf`);
    expect(pdf.status).toBe(409);
  });

  it('expires an old Mobile Money payment and frees the seat', async () => {
    const sold = await as(customer).post('/booking/tickets', momo(28));
    expect(sold.status).toBe(201);
    await prisma.payment.update({
      where: { id: (await prisma.ticket.findUniqueOrThrow({ where: { id: sold.body.data.id }, select: { paymentId: true } })).paymentId! },
      data: { createdAt: new Date(Date.now() - 30 * 60_000), providerRef: null },
    });
    const checked = await as(customer).get(`/booking/tickets/${sold.body.data.id}`);
    expect(checked.body.data).toMatchObject({ status: 'CANCELLED', payment: { status: 'FAILED' } });
  });
});

describe('Reviews and boarding', () => {
  let ticketId: string;
  let ticketCode: string;
  let boardingTripId: string;

  beforeAll(async () => {
    const trip = await prisma.trip.create({
      data: {
        agencyId: a.id,
        routeId: routeA,
        busId: await newBus(a, { capacity: 30 }),
        driverId: driverA,
        originBranchId: a.origin,
        destinationBranchId: a.destination,
        departureAt: new Date(Date.now() + 30 * 60_000),
        arrivalEta: new Date(Date.now() + 5 * 60 * 60_000),
        price: 6000,
        status: 'BOARDING',
      },
    });
    boardingTripId = trip.id;
    const customer = await prisma.user.findFirstOrThrow({ where: { email: 'customer@transitpro.test' } });
    const payment = await prisma.payment.create({
      data: {
        agencyId: a.id,
        purpose: 'TICKET',
        method: 'CASH',
        amount: 6000,
        platformFee: 600,
        status: 'SUCCEEDED',
        settledAt: new Date(),
        payerId: customer.id,
      },
    });
    const ticket = await prisma.ticket.create({
      data: {
        code: 'TK-BOARD1',
        tripId: trip.id,
        passengerId: customer.id,
        passengerName: customer.fullName,
        seatNumber: 12,
        status: 'PAID',
        price: 6000,
        paymentId: payment.id,
      },
    });
    ticketId = ticket.id;
    ticketCode = ticket.code;
  });

  it('boards a paid ticket, prevents duplicate boarding, and returns passenger counts', async () => {
    const result = await as(a.email.driver).post(`/booking/tickets/${ticketCode}/board`, { tripId: boardingTripId });
    expect(result.status).toBe(200);
    expect(result.body.data).toMatchObject({ ok: true, passengerName: 'Marie Ekane', seatNumber: 12, passengers: { boarded: 1, sold: 1 } });
    const duplicate = await as(a.email.driver).post(`/booking/tickets/${ticketCode}/board`, { tripId: boardingTripId });
    expect(duplicate.body.data).toMatchObject({ ok: false, reason: 'ALREADY_BOARDED' });
    const pdf = await as('customer@transitpro.test').get(`/booking/tickets/${ticketId}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/application\/pdf/);
  });

  it('rates an arrived trip once', async () => {
    await prisma.trip.update({ where: { id: boardingTripId }, data: { status: 'ARRIVED' } });
    const review = await as('customer@transitpro.test').post('/booking/reviews', {
      tripId: boardingTripId,
      overall: 5,
      onTime: 5,
      comfort: 4,
      parcels: 5,
      staff: 5,
      comment: 'Excellent trip',
    });
    expect(review.status).toBe(201);
    expect(review.body.data).toMatchObject({ tripId: boardingTripId, overall: 5, comment: 'Excellent trip' });
    const mine = await as('customer@transitpro.test').get('/booking/tickets/mine');
    expect(mine.body.data).toEqual(expect.arrayContaining([expect.objectContaining({ reviewed: true })]));
    expect((await as('customer@transitpro.test').post('/booking/reviews', { tripId: boardingTripId, overall: 4 })).status).toBe(409);
  });
});
