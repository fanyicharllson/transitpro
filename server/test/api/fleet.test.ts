import bcrypt from 'bcryptjs';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '../../src/lib/prisma';
import { fuelLitersPer100Km, isServiceDueSoon } from '../../src/modules/fleet/fleet.service';
import { PASSWORD, arrivedParcel, as, auditLine, buildWorld, parcelBody, type AgencyWorld } from '../world';

// Finance's recordExpense is built by the Finance module. Here we only check that Fleet calls it, in the same
// transaction, with the right expense (and that nothing is saved when Finance refuses).
const recordExpense = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('../../src/modules/finance/finance.service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/modules/finance/finance.service')>()),
  recordExpense,
}));

let a: AgencyWorld;
let b: AgencyWorld;
let fleetA: string; // fleet manager of agency A (email)
let fleetB: string;
let worldBusA: string; // the bus of A's scheduled trip

const DAY = 24 * 3600_000;

// The shared world has no fleet manager: add one per agency
async function fleetManager(w: AgencyWorld, slug: string): Promise<string> {
  const email = `fleet@${slug}.test`;
  await prisma.user.create({
    data: {
      email,
      fullName: `Fleet ${slug}`,
      role: 'FLEET_MANAGER',
      passwordHash: await bcrypt.hash(PASSWORD, 4),
      agencyId: w.id,
      employee: { create: { agencyId: w.id, branchId: w.origin, jobTitle: 'Fleet manager' } },
    },
  });
  return email;
}

let plate = 100;
const busBody = (over: object = {}) => ({ plateNumber: `CE ${++plate} AB`, model: 'Mercedes Tourismo', capacity: 70, busClass: 'VIP', odometerKm: 1000, ...over });

beforeAll(async () => {
  ({ a, b } = await buildWorld());
  fleetA = await fleetManager(a, 'alpha');
  fleetB = await fleetManager(b, 'beta');
  worldBusA = (await prisma.trip.findUniqueOrThrow({ where: { id: a.tripId } })).busId;
});

describe('Fuel use and service date rules', () => {
  it('computes litres per 100 km from full-tank fills', () => {
    expect(fuelLitersPer100Km([])).toBeNull();
    expect(fuelLitersPer100Km([{ liters: 100, odometerKm: 1000 }])).toBeNull();
    expect(fuelLitersPer100Km([{ liters: 100, odometerKm: 1000 }, { liters: 50, odometerKm: 1000 }])).toBeNull();
    // The first fill is not counted: it was burned before the period
    const fills = [
      { liters: 140, odometerKm: 2000 },
      { liters: 100, odometerKm: 1000 },
      { liters: 140, odometerKm: 1500 },
    ];
    expect(fuelLitersPer100Km(fills)).toBe(28);
  });
  it('says a service is due soon inside 7 days, and when it is late', () => {
    const now = new Date('2026-11-02T08:00:00.000Z');
    expect(isServiceDueSoon(null, now)).toBe(false);
    expect(isServiceDueSoon(new Date('2026-11-05T00:00:00.000Z'), now)).toBe(true);
    expect(isServiceDueSoon(new Date('2026-10-30T00:00:00.000Z'), now)).toBe(true);
    expect(isServiceDueSoon(new Date('2026-12-20T00:00:00.000Z'), now)).toBe(false);
  });
});

describe('Add a bus', () => {
  it('saves the bus with a clean plate number', async () => {
    const r = await as(fleetA).post('/fleet/buses', busBody({ plateNumber: '  ce 482   ab ' }));
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ plateNumber: 'CE 482 AB', capacity: 70, busClass: 'VIP', status: 'ACTIVE', odometerKm: 1000, nextServiceDue: null, serviceDueSoon: false, fuelLitersPer100Km: null });
    expect(await auditLine({ action: 'fleet.bus_add', agencyId: a.id })).toBeTruthy();
  });
  it('refuses a plate already registered, in this agency or another one', async () => {
    const body = busBody();
    expect((await as(fleetA).post('/fleet/buses', body)).status).toBe(201);
    expect((await as(fleetA).post('/fleet/buses', { ...body, plateNumber: body.plateNumber.toLowerCase() })).status).toBe(409);
    const other = await as(fleetB).post('/fleet/buses', body);
    expect(other.status).toBe(409);
    expect(JSON.stringify(other.body)).not.toContain('alpha'); // does not say who has it
  });
  it('checks the fields', async () => {
    for (const bad of [{ capacity: 3 }, { capacity: 70.5 }, { model: '' }, { plateNumber: 'C$ 1!' }, { busClass: 'LUXURY' }, { odometerKm: -5 }, { nextServiceDue: 'tomorrow' }])
      expect((await as(fleetA).post('/fleet/buses', busBody(bad))).status).toBe(400);
  });
  it('lets only the fleet manager (and the owner) add a bus', async () => {
    for (const who of [a.email.manager, a.email.agent, a.email.driver, a.email.courier, a.email.accountant, 'customer@transitpro.test'])
      expect((await as(who).post('/fleet/buses', busBody())).status).toBe(403);
    expect((await as(a.email.owner).post('/fleet/buses', busBody())).status).toBe(201);
    expect((await as(null).post('/fleet/buses', busBody())).status).toBe(401);
  });
});

describe('List buses', () => {
  it('shows service due soon and fuel use, the most urgent service first', async () => {
    const soon = await as(fleetA).post('/fleet/buses', busBody({ nextServiceDue: new Date(Date.now() + 3 * DAY).toISOString() }));
    const busId: string = soon.body.data.id;
    const recordedById = (await prisma.employee.findFirstOrThrow({ where: { user: { email: fleetA } } })).id;
    for (const [liters, odometerKm] of [[100, 1000], [140, 1500], [140, 2000]])
      await prisma.fuelLog.create({ data: { busId, liters, odometerKm, cost: liters * 840, recordedById } });

    const list = await as(fleetA).get('/fleet/buses');
    expect(list.status).toBe(200);
    expect(list.body.data).toMatchObject({ page: 1, limit: 20 });
    expect(list.body.data.items[0]).toMatchObject({ id: busId, serviceDueSoon: true, fuelLitersPer100Km: 28 });
    expect(list.body.data.total).toBe(list.body.data.items.length);
  });
  it('filters by status and plate, and pages', async () => {
    const { body } = await as(fleetA).post('/fleet/buses', busBody({ plateNumber: 'LT 777 ZZ' }));
    await prisma.bus.update({ where: { id: body.data.id }, data: { status: 'OUT_OF_SERVICE' } });
    const out = await as(fleetA).get('/fleet/buses?status=OUT_OF_SERVICE');
    expect(out.body.data.items.map((x: { plateNumber: string }) => x.plateNumber)).toEqual(['LT 777 ZZ']);
    expect((await as(fleetA).get('/fleet/buses?q=lt%20777')).body.data.total).toBe(1);
    const page = await as(fleetA).get('/fleet/buses?limit=1&page=2');
    expect(page.body.data.items).toHaveLength(1);
    expect(page.body.data.total).toBeGreaterThan(2);
    expect((await as(fleetA).get('/fleet/buses?status=BROKEN')).status).toBe(400);
  });
  it('lets the branch manager read the list, not drivers, couriers or customers', async () => {
    expect((await as(a.email.manager).get('/fleet/buses')).status).toBe(200);
    for (const who of [a.email.driver, a.email.courier, a.email.agent, 'customer@transitpro.test'])
      expect((await as(who).get('/fleet/buses')).status).toBe(403);
  });
});

describe('Update a bus', () => {
  it('changes the service date and the odometer, never down', async () => {
    const { body } = await as(fleetA).post('/fleet/buses', busBody({ odometerKm: 5000 }));
    const due = new Date(Date.now() + 2 * DAY).toISOString();
    const r = await as(fleetA).patch(`/fleet/buses/${body.data.id}`, { nextServiceDue: due, odometerKm: 5200 });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ nextServiceDue: due, odometerKm: 5200, serviceDueSoon: true });
    expect((await as(fleetA).patch(`/fleet/buses/${body.data.id}`, { odometerKm: 4000 })).status).toBe(400);
    expect((await as(fleetA).patch(`/fleet/buses/${body.data.id}`, { nextServiceDue: null })).body.data.nextServiceDue).toBeNull();
    expect((await as(fleetA).patch(`/fleet/buses/${body.data.id}`, {})).status).toBe(400);
  });
  it('puts a bus in maintenance only through a maintenance record', async () => {
    const { body } = await as(fleetA).post('/fleet/buses', busBody());
    expect((await as(fleetA).patch(`/fleet/buses/${body.data.id}`, { status: 'IN_MAINTENANCE' })).status).toBe(400);
    await prisma.bus.update({ where: { id: body.data.id }, data: { status: 'IN_MAINTENANCE' } });
    expect((await as(fleetA).patch(`/fleet/buses/${body.data.id}`, { status: 'ACTIVE' })).status).toBe(409);
  });
  it('takes a bus out of service only when no trip is waiting for it', async () => {
    expect((await as(fleetA).patch(`/fleet/buses/${worldBusA}`, { status: 'OUT_OF_SERVICE' })).status).toBe(409);
    const { body } = await as(fleetA).post('/fleet/buses', busBody());
    const out = await as(fleetA).patch(`/fleet/buses/${body.data.id}`, { status: 'OUT_OF_SERVICE' });
    expect(out.body.data.status).toBe('OUT_OF_SERVICE');
    expect((await as(fleetA).patch(`/fleet/buses/${body.data.id}`, { status: 'ACTIVE' })).body.data.status).toBe('ACTIVE');
  });
  it('is not held by an old trip that was never closed', async () => {
    const { body } = await as(fleetA).post('/fleet/buses', busBody());
    await tripOn(body.data.id, { departureAt: new Date(Date.now() - 2 * DAY), arrivalEta: new Date(Date.now() - DAY) }); // still SCHEDULED
    expect((await as(fleetA).patch(`/fleet/buses/${body.data.id}`, { status: 'OUT_OF_SERVICE' })).body.data.status).toBe('OUT_OF_SERVICE');
  });
});

describe('Agency isolation', () => {
  it("never shows or changes another agency's bus", async () => {
    const listB = await as(fleetB).get('/fleet/buses?limit=100');
    expect(listB.body.data.items.map((x: { id: string }) => x.id)).not.toContain(worldBusA);
    expect((await as(fleetB).patch(`/fleet/buses/${worldBusA}`, { model: 'Stolen' })).status).toBe(404);
    expect((await prisma.bus.findUniqueOrThrow({ where: { id: worldBusA } })).model).not.toBe('Stolen');
  });
});

// ─────────────── Maintenance, fuel, driver on the road, live map ───────────────

beforeEach(() => {
  recordExpense.mockReset();
  recordExpense.mockImplementation(async () => ({}));
});

const newBus = async (over: object = {}): Promise<string> => (await as(fleetA).post('/fleet/buses', busBody(over))).body.data.id;
const busOf = (id: string) => prisma.bus.findUniqueOrThrow({ where: { id } });

// A trip like the world's one (same route and branches) on another bus
async function tripOn(busId: string, over: object = {}) {
  const t = await prisma.trip.findUniqueOrThrow({ where: { id: a.tripId } });
  return prisma.trip.create({
    data: { agencyId: a.id, routeId: t.routeId, busId, driverId: t.driverId, originBranchId: t.originBranchId, destinationBranchId: t.destinationBranchId, departureAt: new Date(Date.now() + DAY), arrivalEta: new Date(Date.now() + DAY + 4 * 3600_000), price: 6000, ...over },
  });
}

describe('Maintenance', () => {
  it('puts the bus in maintenance, counts its trips taken off sale and sends the cost to Finance', async () => {
    const busId = await newBus();
    await tripOn(busId);
    const r = await as(fleetA).post('/fleet/maintenance', { busId, type: 'SCHEDULED_SERVICE', description: 'Oil change, brake pads', cost: 185000 });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ busId, type: 'SCHEDULED_SERVICE', cost: 185000, completedAt: null, tripsBlocked: 1 });
    expect((await busOf(busId)).status).toBe('IN_MAINTENANCE');
    expect(recordExpense).toHaveBeenCalledOnce();
    expect(recordExpense.mock.calls[0][1]).toMatchObject({ agencyId: a.id, category: 'MAINTENANCE', amount: 185000, busId });
    expect(await auditLine({ action: 'fleet.maintenance_open', agencyId: a.id })).toBeTruthy();
    // Only one open record per bus
    expect((await as(fleetA).post('/fleet/maintenance', { busId, type: 'REPAIR', description: 'Again' })).status).toBe(409);
  });
  it('records no expense without a cost, and refuses a breakdown typed by the office', async () => {
    const busId = await newBus();
    expect((await as(fleetA).post('/fleet/maintenance', { busId, type: 'BREAKDOWN', description: 'Engine' })).status).toBe(400);
    expect((await as(fleetA).post('/fleet/maintenance', { busId, type: 'INSPECTION', description: 'Yearly check' })).status).toBe(201);
    expect(recordExpense).not.toHaveBeenCalled();
  });
  it('saves nothing when Finance refuses the expense', async () => {
    const busId = await newBus();
    recordExpense.mockRejectedValueOnce(new Error('finance down'));
    expect((await as(fleetA).post('/fleet/maintenance', { busId, type: 'REPAIR', description: 'Gearbox', cost: 90000 })).status).toBe(500);
    expect((await busOf(busId)).status).toBe('ACTIVE');
    expect(await prisma.maintenanceRecord.count({ where: { busId } })).toBe(0);
  });
  it('completes the work: the bus is active again, with its new service date, once only', async () => {
    const busId = await newBus({ odometerKm: 8000 });
    const open = await as(fleetA).post('/fleet/maintenance', { busId, type: 'REPAIR', description: 'Clutch' });
    const id = open.body.data.id;
    expect((await as(fleetA).post(`/fleet/maintenance/${id}/complete`, { odometerKm: 7000 })).status).toBe(400);
    const due = new Date(Date.now() + 90 * DAY).toISOString();
    const done = await as(fleetA).post(`/fleet/maintenance/${id}/complete`, { odometerKm: 8050, nextServiceDue: due });
    expect(done.status).toBe(200);
    expect(done.body.data.completedAt).not.toBeNull();
    expect(await busOf(busId)).toMatchObject({ status: 'ACTIVE', odometerKm: 8050, nextServiceDue: new Date(due) });
    expect((await as(fleetA).post(`/fleet/maintenance/${id}/complete`, {})).status).toBe(409);
  });
  it('lists the history of a bus, newest first', async () => {
    const busId = await newBus();
    const first = await as(fleetA).post('/fleet/maintenance', { busId, type: 'INSPECTION', description: 'First' });
    await as(fleetA).post(`/fleet/maintenance/${first.body.data.id}/complete`, {});
    await as(fleetA).post('/fleet/maintenance', { busId, type: 'REPAIR', description: 'Second' });
    const h = await as(fleetA).get(`/fleet/buses/${busId}/maintenance`);
    expect(h.body.data.map((r: { description: string }) => r.description)).toEqual(['Second', 'First']);
    expect(h.body.data[1].tripsBlocked).toBe(0);
  });
  it("lets only the fleet manager do it, inside their own agency", async () => {
    const busId = await newBus();
    expect((await as(a.email.manager).post('/fleet/maintenance', { busId, type: 'REPAIR', description: 'Brakes' })).status).toBe(403);
    expect((await as(fleetB).post('/fleet/maintenance', { busId, type: 'REPAIR', description: 'Brakes' })).status).toBe(404);
    expect((await as(fleetB).get(`/fleet/buses/${busId}/maintenance`)).status).toBe(404);
    const open = await as(fleetA).post('/fleet/maintenance', { busId, type: 'REPAIR', description: 'Brakes' });
    expect((await as(fleetB).post(`/fleet/maintenance/${open.body.data.id}/complete`, {})).status).toBe(404);
  });
});

describe('Fuel', () => {
  it('records a fill, moves the odometer and sends the cost to Finance', async () => {
    const busId = await newBus({ odometerKm: 1000 });
    const r = await as(fleetA).post('/fleet/fuel', { busId, liters: 120, cost: 100800, odometerKm: 1000 });
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ busId, liters: 120, cost: 100800, odometerKm: 1000, recordedBy: 'Fleet alpha' });
    expect(recordExpense.mock.calls[0][1]).toMatchObject({ category: 'FUEL', amount: 100800, busId });
    await as(fleetA).post('/fleet/fuel', { busId, liters: 140, cost: 117600, odometerKm: 1500 });
    expect((await busOf(busId)).odometerKm).toBe(1500);
    const row = (await as(fleetA).get('/fleet/buses?limit=100')).body.data.items.find((b: { id: string }) => b.id === busId);
    expect(row.fuelLitersPer100Km).toBe(28);
    expect((await as(fleetA).post('/fleet/fuel', { busId, liters: 50, cost: 42000, odometerKm: 1400 })).status).toBe(400);
  });
  it('checks the numbers', async () => {
    const busId = await newBus();
    for (const bad of [{ liters: 0 }, { cost: 0 }, { cost: 10.5 }, { odometerKm: -1 }])
      expect((await as(fleetA).post('/fleet/fuel', { busId, liters: 50, cost: 42000, odometerKm: 2000, ...bad })).status).toBe(400);
  });
  it('lets a driver record fuel only for the bus of their trip', async () => {
    expect((await as(a.email.driver).post('/fleet/fuel', { busId: worldBusA, liters: 60, cost: 50400, odometerKm: 100 })).status).toBe(201);
    const other = await newBus();
    expect((await as(a.email.driver).post('/fleet/fuel', { busId: other, liters: 60, cost: 50400, odometerKm: 1000 })).status).toBe(403);
    expect((await as(a.email.courier).post('/fleet/fuel', { busId: worldBusA, liters: 60, cost: 50400, odometerKm: 200 })).status).toBe(403);
    expect((await as(fleetB).post('/fleet/fuel', { busId: worldBusA, liters: 60, cost: 50400, odometerKm: 200 })).status).toBe(404);
  });
});

describe('Live position and live map', () => {
  it('shares the position only while the trip is boarding or on the road, for its own driver', async () => {
    const at = (body: object, who = a.email.driver, trip = a.tripId) => as(who).post(`/fleet/trips/${trip}/location`, body);
    expect((await at({ lat: 4.05, lng: 9.7 })).status).toBe(409); // still SCHEDULED
    await prisma.trip.update({ where: { id: a.tripId }, data: { status: 'DEPARTED' } });
    const r = await at({ lat: 4.05, lng: 9.7 });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ tripId: a.tripId, lat: 4.05, lng: 9.7 });
    expect(await prisma.trip.findUniqueOrThrow({ where: { id: a.tripId } })).toMatchObject({ lastLat: 4.05, lastLng: 9.7 });
    expect((await at({ lat: 200, lng: 9.7 })).status).toBe(400);
    expect((await at({ lat: 4, lng: 9 }, a.email.courier)).status).toBe(403);
    expect((await at({ lat: 4, lng: 9 }, b.email.driver)).status).toBe(404);
    const noDriver = await tripOn(await newBus(), { driverId: null, status: 'DEPARTED' });
    expect((await at({ lat: 4, lng: 9 }, a.email.driver, noDriver.id)).status).toBe(403);
  });
  it('shows the buses on the road and the couriers out, of this agency only', async () => {
    await prisma.trip.update({ where: { id: a.tripId }, data: { status: 'SCHEDULED' } }); // a parcel can still be loaded
    const { code } = await arrivedParcel(a, { homeDelivery: true, deliveryAddress: 'Bastos, Yaoundé' });
    await as(a.email.destAgent).post(`/parcels/${code}/scan`, { type: 'HANDED_TO_COURIER', courierId: a.courierEmployeeId });
    await prisma.trip.update({ where: { id: a.tripId }, data: { status: 'DEPARTED', arrivalEta: new Date(Date.now() - 600_000) } });

    const map = await as(a.email.manager).get('/fleet/live');
    expect(map.status).toBe(200);
    expect(map.body.data.buses.find((x: { tripId: string }) => x.tripId === a.tripId)).toMatchObject({ busPlate: 'LT-001-AA', from: 'Douala', to: 'Yaoundé', status: 'DEPARTED', lat: 4.05, lng: 9.7, late: true });
    expect(map.body.data.couriers).toEqual([expect.objectContaining({ employeeId: a.courierEmployeeId, parcelsOut: 1 })]);

    const other = await as(fleetB).get('/fleet/live');
    expect(JSON.stringify(other.body)).not.toContain(a.tripId);
    expect(other.body.data.couriers).toEqual([]);
    for (const who of [a.email.driver, a.email.courier, a.email.agent])
      expect((await as(who).get('/fleet/live')).status).toBe(403);
  });
});

describe('Breakdown on the road', () => {
  it('puts the bus in maintenance and marks where it stopped', async () => {
    await prisma.trip.update({ where: { id: a.tripId }, data: { status: 'DEPARTED' } });
    const body = { tripId: a.tripId, description: 'Engine overheating', lat: 3.8, lng: 10.13 };
    expect((await as(b.email.driver).post('/fleet/breakdowns', body)).status).toBe(404);
    expect((await as(a.email.courier).post('/fleet/breakdowns', body)).status).toBe(403);
    const r = await as(a.email.driver).post('/fleet/breakdowns', body);
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ busId: worldBusA, type: 'BREAKDOWN', completedAt: null });
    expect(r.body.data.description).toContain('Engine overheating');
    expect((await busOf(worldBusA)).status).toBe('IN_MAINTENANCE');
    expect(await prisma.trip.findUniqueOrThrow({ where: { id: a.tripId } })).toMatchObject({ lastLat: 3.8, lastLng: 10.13 });
    expect((await as(a.email.driver).post('/fleet/breakdowns', body)).status).toBe(409); // already reported
    expect(recordExpense).not.toHaveBeenCalled(); // the cost is known after the repair
  });
  it('refuses a finished trip', async () => {
    const done = await tripOn(await newBus(), { status: 'ARRIVED' });
    expect((await as(a.email.driver).post('/fleet/breakdowns', { tripId: done.id, description: 'Flat tyre' })).status).toBe(400);
  });
});

describe('Fleet page: counters and the panel of one bus', () => {
  it('counts buses per status, trips blocked, services due and fuel this month', async () => {
    // Agency B starts with the world's bus only: every number below is known
    const add = async (over: object = {}) => (await as(fleetB).post('/fleet/buses', busBody(over))).body.data.id as string;
    const soon = await add({ nextServiceDue: new Date(Date.now() + 3 * DAY).toISOString(), odometerKm: 1000 });
    await add({ nextServiceDue: new Date(Date.now() - 2 * DAY).toISOString() }); // overdue
    const out = await add({ nextServiceDue: new Date(Date.now() - 9 * DAY).toISOString() });
    await as(fleetB).patch(`/fleet/buses/${out}`, { status: 'OUT_OF_SERVICE' }); // not serviced: not counted as due
    const repair = await add();
    const t = await prisma.trip.findUniqueOrThrow({ where: { id: b.tripId } });
    await prisma.trip.create({ data: { agencyId: b.id, routeId: t.routeId, busId: repair, originBranchId: t.originBranchId, destinationBranchId: t.destinationBranchId, departureAt: new Date(Date.now() + DAY), arrivalEta: new Date(Date.now() + 2 * DAY), price: 6000 } });
    await as(fleetB).post('/fleet/maintenance', { busId: repair, type: 'REPAIR', description: 'Gearbox' });
    await as(fleetB).post('/fleet/fuel', { busId: soon, liters: 100, cost: 84000, odometerKm: 1000 });
    await as(fleetB).post('/fleet/fuel', { busId: soon, liters: 140, cost: 117600, odometerKm: 1500 });

    const r = await as(fleetB).get('/fleet/stats');
    expect(r.status).toBe(200);
    expect(r.body.data).toEqual({
      total: 5,
      active: 3,
      inMaintenance: 1,
      outOfService: 1,
      tripsBlocked: 1,
      serviceDue: 2,
      serviceOverdue: 1,
      fuelThisMonth: { cost: 201600, litersPer100Km: 28 },
    });
    expect((await as(b.email.manager).get('/fleet/stats')).status).toBe(200);
    expect((await as(b.email.driver).get('/fleet/stats')).status).toBe(403);
  });

  it('shows one bus: open repair, trips blocked, spent this year, fuel fills and history', async () => {
    const busId = await newBus({ odometerKm: 100 });
    await tripOn(busId);
    const done = await as(fleetA).post('/fleet/maintenance', { busId, type: 'INSPECTION', description: 'Visite technique' });
    await as(fleetA).post(`/fleet/maintenance/${done.body.data.id}/complete`, {});
    const open = await as(fleetA).post('/fleet/maintenance', { busId, type: 'REPAIR', description: 'Front brakes' });
    await as(a.email.driver).post('/fleet/fuel', { busId, liters: 60, cost: 50400, odometerKm: 200 }); // the driver of its trip
    const recordedById = (await prisma.employee.findFirstOrThrow({ where: { user: { email: fleetA } } })).id;
    const lastYear = new Date(new Date().getFullYear() - 1, 5, 1);
    await prisma.expense.createMany({
      data: [
        { agencyId: a.id, busId, category: 'MAINTENANCE', amount: 185000, description: 'Front brakes', recordedById },
        { agencyId: a.id, busId, category: 'FUEL', amount: 99999, description: 'Last year', recordedById, incurredAt: lastYear },
      ],
    });

    const r = await as(fleetA).get(`/fleet/buses/${busId}`);
    expect(r.status).toBe(200);
    expect(r.body.data.bus).toMatchObject({ id: busId, status: 'IN_MAINTENANCE' });
    expect(r.body.data.openMaintenance).toMatchObject({ id: open.body.data.id, description: 'Front brakes', tripsBlocked: 1 });
    expect(r.body.data.tripsBlocked).toBe(1);
    expect(r.body.data.spentThisYear).toBe(185000);
    expect(r.body.data.fuelFills).toEqual([expect.objectContaining({ liters: 60, cost: 50400, byDriver: true, busPlate: r.body.data.bus.plateNumber })]);
    expect(r.body.data.maintenance.map((m: { description: string }) => m.description)).toEqual(['Front brakes', 'Visite technique']);

    expect((await as(a.email.manager).get(`/fleet/buses/${busId}`)).status).toBe(200);
    expect((await as(a.email.driver).get(`/fleet/buses/${busId}`)).status).toBe(403);
    expect((await as(fleetB).get(`/fleet/buses/${busId}`)).status).toBe(404);
  });
});

describe('Live map details', () => {
  it("counts the bus's passengers and parcels, and the courier's day", async () => {
    const customer = await prisma.user.findFirstOrThrow({ where: { email: 'customer@transitpro.test' } });
    const ticket = (seatNumber: number, status: 'PAID' | 'BOARDED' | 'CANCELLED') => ({ code: `TK-LIVE-${seatNumber}`, tripId: a.tripId, passengerId: customer.id, passengerName: 'Marie Ekane', seatNumber, status, price: 6000 });
    await prisma.ticket.createMany({ data: [ticket(1, 'PAID'), ticket(2, 'BOARDED'), ticket(3, 'CANCELLED')] });

    // Three parcels for the courier (delivered, refused, still to deliver) and one parcel on the bus
    await prisma.trip.update({ where: { id: a.tripId }, data: { status: 'SCHEDULED' } });
    const home = { homeDelivery: true, deliveryAddress: 'Bastos, rue 1.750' };
    const parcels = [await arrivedParcel(a, home), await arrivedParcel(a, home), await arrivedParcel(a, home)];
    for (const p of parcels) await as(a.email.destAgent).post(`/parcels/${p.code}/scan`, { type: 'HANDED_TO_COURIER', courierId: a.courierEmployeeId });
    const onBus = await as(a.email.agent).post('/parcels', parcelBody(a));
    await as(a.email.agent).post(`/parcels/${onBus.body.data.parcel.trackingCode}/scan`, { type: 'LOADED', tripId: a.tripId });
    await prisma.trip.update({ where: { id: a.tripId }, data: { status: 'DEPARTED' } });
    const delivered = await as(a.email.courier).post(`/parcels/${parcels[0].code}/deliver`, { otp: parcels[0].otp, photoUrl: 'https://example.com/d.jpg', lat: 3.87, lng: 11.52 });
    expect(delivered.body.data.status).toBe('DELIVERED');
    expect((await as(a.email.courier).post(`/parcels/${parcels[1].code}/refuse`, { reason: 'Seal broken' })).status).toBe(200);
    await prisma.cashRemittance.create({ data: { employeeId: a.courierEmployeeId, branchId: a.destination, day: new Date(), amountDue: 8500 } });

    const map = (await as(a.email.manager).get('/fleet/live')).body.data;
    expect(map.buses.find((x: { tripId: string }) => x.tripId === a.tripId)).toMatchObject({ passengers: 2, seats: 30, parcels: 1 });
    // One more parcel was already out with this courier (live map test above)
    expect(map.couriers).toEqual([expect.objectContaining({ employeeId: a.courierEmployeeId, branch: 'Mvan', parcelsOut: 2, delivered: 1, refused: 1, cashToRemit: 8500, lat: 3.87, lng: 11.52 })]);

    const route = await as(fleetA).get(`/fleet/live/couriers/${a.courierEmployeeId}`);
    expect(route.status).toBe(200);
    expect(route.body.data).toMatchObject({ employeeId: a.courierEmployeeId, branch: 'Mvan' });
    expect(route.body.data.stops.map((s: { status: string }) => s.status)).toEqual(['DELIVERED', 'REFUSED', 'TO_DELIVER', 'TO_DELIVER']);
    expect(route.body.data.stops[0]).toMatchObject({ trackingCode: parcels[0].code, place: 'Bastos, rue 1.750', note: null });
    expect(route.body.data.stops[1]).toMatchObject({ trackingCode: parcels[1].code, note: 'Seal broken' });
  });

  it("shows a courier's stops only to managers of the same agency", async () => {
    const driver = await prisma.employee.findFirstOrThrow({ where: { user: { email: a.email.driver } } });
    expect((await as(fleetA).get(`/fleet/live/couriers/${driver.id}`)).status).toBe(404); // not a courier
    expect((await as(fleetB).get(`/fleet/live/couriers/${a.courierEmployeeId}`)).status).toBe(404);
    expect((await as(a.email.driver).get(`/fleet/live/couriers/${a.courierEmployeeId}`)).status).toBe(403);
  });
});
