import type { Bus, MaintenanceRecord as MaintenanceRow, Prisma } from '@prisma/client';
import type { BusDetail, BusRow, CourierRoute, FleetStats, FuelLogRow, LiveMap, LocationSaved, MaintenanceRecord, Paginated } from '@contracts/api-types';
import { prisma } from '../../lib/prisma';
import { badRequest, conflict, forbidden, notFound } from '../../lib/http-error';
import * as finance from '../finance/finance.service';
import type {
  BreakdownInput,
  BusListQuery,
  CompleteMaintenanceInput,
  CreateBusInput,
  FuelInput,
  LocationInput,
  OpenMaintenanceInput,
  UpdateBusInput,
} from './fleet.schemas';

// Fleet & Maintenance. Server: Ngwese Fidel. UML: Ngwese Fidel.
//
//   Agency isolation .... every query filters by the agencyId of the logged-in user, never one sent by the app.
//   Bus status .......... ACTIVE buses can be put on trips. IN_MAINTENANCE is set and cleared only by the
//                         maintenance endpoints (they block the bus's future trips and record the cost in Finance).
//   Fuel use ............ litres per 100 km, from the bus's recent fills (see fuelLitersPer100Km).
//   Costs ............... repairs and fuel are recorded in Finance through finance.recordExpense, in the same
//                         transaction: Fleet never writes the Expense table itself.
//   Trips off sale ...... a bus IN_MAINTENANCE has its upcoming trips blocked: Booking refuses to sell a seat or
//                         schedule a trip on a bus that is not ACTIVE. tripsBlocked tells the manager how many.

const SERVICE_SOON_DAYS = 7;
const FUEL_FILLS_FOR_AVERAGE = 10;
const UPCOMING_TRIP: Prisma.TripWhereInput = { status: { in: ['SCHEDULED', 'BOARDING'] } };

type BusWithFuel = Bus & { fuelLogs: { liters: number; odometerKm: number }[] };

const withFuel = {
  fuelLogs: { select: { liters: true, odometerKm: true }, orderBy: { filledAt: 'desc' }, take: FUEL_FILLS_FOR_AVERAGE },
} satisfies Prisma.BusInclude;

// Full-tank method: the fuel put in at each fill after the first one was burned since the previous fill.
// So: litres of every fill except the oldest, divided by the km between the oldest and newest fill.
export function fuelLitersPer100Km(fills: { liters: number; odometerKm: number }[]): number | null {
  if (fills.length < 2) return null;
  const sorted = [...fills].sort((x, y) => x.odometerKm - y.odometerKm);
  const km = (sorted.at(-1)?.odometerKm ?? 0) - sorted[0].odometerKm;
  if (km <= 0) return null;
  const liters = sorted.slice(1).reduce((sum, f) => sum + f.liters, 0);
  return Math.round((liters / km) * 1000) / 10; // one decimal: 27.9
}

// Overdue counts as "soon": the dashboard must show it until the service is done
export function isServiceDueSoon(nextServiceDue: Date | null, now = new Date()): boolean {
  if (!nextServiceDue) return false;
  return nextServiceDue.getTime() - now.getTime() < SERVICE_SOON_DAYS * 24 * 3_600_000;
}

function toBusRow(bus: BusWithFuel): BusRow {
  return {
    id: bus.id,
    plateNumber: bus.plateNumber,
    model: bus.model,
    capacity: bus.capacity,
    busClass: bus.busClass,
    status: bus.status,
    odometerKm: bus.odometerKm,
    nextServiceDue: bus.nextServiceDue?.toISOString() ?? null,
    serviceDueSoon: isServiceDueSoon(bus.nextServiceDue),
    fuelLitersPer100Km: fuelLitersPer100Km(bus.fuelLogs),
  };
}

// The bus, only if it belongs to this agency. Another agency's bus is "not found", never "forbidden",
// so nobody can learn which ids exist elsewhere.
async function findBus(id: string, agencyId: string): Promise<Bus> {
  const bus = await prisma.bus.findFirst({ where: { id, agencyId } });
  if (!bus) throw notFound('Bus');
  return bus;
}

// GET /fleet/buses: Web · Fleet list, Dashboard "Bus needing attention"
export async function listBuses(query: BusListQuery, agencyId: string): Promise<Paginated<BusRow>> {
  const where: Prisma.BusWhereInput = {
    agencyId,
    ...(query.status ? { status: query.status } : {}),
    ...(query.q ? { plateNumber: { contains: query.q.toUpperCase().replace(/\s+/g, ' ') } } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.bus.findMany({
      where,
      include: withFuel,
      // The ones needing attention first: earliest service date on top, buses without a date last
      orderBy: [{ nextServiceDue: { sort: 'asc', nulls: 'last' } }, { plateNumber: 'asc' }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    prisma.bus.count({ where }),
  ]);
  return { items: items.map(toBusRow), page: query.page, limit: query.limit, total };
}

// POST /fleet/buses
export async function createBus(input: CreateBusInput, agencyId: string): Promise<BusRow> {
  // Plates are unique in the whole country, so this checks every agency. The message does not say which
  // agency has it. (Two requests at the same moment are still stopped by the unique index: 409 too.)
  if (await prisma.bus.findUnique({ where: { plateNumber: input.plateNumber }, select: { id: true } }))
    throw conflict('A bus with this plate number is already registered');
  const bus = await prisma.bus.create({
    data: {
      agencyId,
      plateNumber: input.plateNumber,
      model: input.model,
      capacity: input.capacity,
      busClass: input.busClass,
      odometerKm: input.odometerKm,
      nextServiceDue: input.nextServiceDue ? new Date(input.nextServiceDue) : null,
    },
    include: withFuel,
  });
  return toBusRow(bus);
}

// PATCH /fleet/buses/:id
export async function updateBus(id: string, input: UpdateBusInput, agencyId: string): Promise<BusRow> {
  const bus = await findBus(id, agencyId);

  if (input.status && input.status !== bus.status) {
    // Leaving maintenance goes through POST /fleet/maintenance/:id/complete, which closes the record
    if (bus.status === 'IN_MAINTENANCE')
      throw conflict('This bus is in maintenance: complete the maintenance record to change its status');
    // Passengers already hold tickets on its next trips: the branch manager must move them to another bus first.
    // Only trips still to come: an old trip that was never closed does not hold the bus.
    if (input.status === 'OUT_OF_SERVICE') {
      const upcoming = await blockedTrips(prisma, bus.id);
      if (upcoming > 0)
        throw conflict(`This bus has ${upcoming} upcoming trip(s): give them another bus before taking it out of service`, { upcomingTrips: upcoming });
    }
  }

  // A meter only goes up: a lower value is a typing mistake, and it would break the fuel average
  if (input.odometerKm !== undefined && input.odometerKm < bus.odometerKm)
    throw badRequest(`The odometer cannot go down (now ${bus.odometerKm} km)`, { odometerKm: bus.odometerKm });

  const updated = await prisma.bus.update({
    where: { id: bus.id },
    data: {
      model: input.model,
      capacity: input.capacity,
      busClass: input.busClass,
      status: input.status,
      odometerKm: input.odometerKm,
      ...(input.nextServiceDue !== undefined ? { nextServiceDue: input.nextServiceDue ? new Date(input.nextServiceDue) : null } : {}),
    },
    include: withFuel,
  });
  return toBusRow(updated);
}

// ─────────────── Maintenance ───────────────

export interface StaffContext {
  agencyId: string;
  employeeId: string;
}

type Tx = Prisma.TransactionClient;
type RecordWithBus = MaintenanceRow & { bus: { plateNumber: string } };

const MAINTENANCE_HISTORY = 50;

// Upcoming trips that cannot be sold while the bus is not ACTIVE
function blockedTrips(db: Tx | typeof prisma, busId: string): Promise<number> {
  return db.trip.count({ where: { busId, ...UPCOMING_TRIP, departureAt: { gt: new Date() } } });
}

function toMaintenance(r: RecordWithBus, tripsBlocked: number): MaintenanceRecord {
  return {
    id: r.id,
    busId: r.busId,
    busPlate: r.bus.plateNumber,
    type: r.type,
    description: r.description,
    cost: r.cost,
    startedAt: r.startedAt.toISOString(),
    completedAt: r.completedAt?.toISOString() ?? null,
    tripsBlocked,
  };
}

// Only one open record per bus: the status change is conditional, so two managers clicking at the same
// moment cannot both open one.
async function putInMaintenance(tx: Tx, bus: Bus): Promise<void> {
  const changed = await tx.bus.updateMany({ where: { id: bus.id, status: { not: 'IN_MAINTENANCE' } }, data: { status: 'IN_MAINTENANCE' } });
  if (changed.count === 0) throw conflict(`${bus.plateNumber} is already in maintenance: complete the open record first`);
}

// GET /fleet/buses/:id/maintenance: newest first
export async function maintenanceHistory(busId: string, agencyId: string): Promise<MaintenanceRecord[]> {
  const bus = await findBus(busId, agencyId);
  const records = await prisma.maintenanceRecord.findMany({
    where: { busId: bus.id },
    include: { bus: { select: { plateNumber: true } } },
    orderBy: { startedAt: 'desc' },
    take: MAINTENANCE_HISTORY,
  });
  const blocked = records.some((r) => !r.completedAt) ? await blockedTrips(prisma, bus.id) : 0;
  return records.map((r) => toMaintenance(r, r.completedAt ? 0 : blocked));
}

// POST /fleet/maintenance: bus IN_MAINTENANCE (its upcoming trips stop selling), cost to Finance
export function openMaintenance(input: OpenMaintenanceInput, ctx: StaffContext): Promise<MaintenanceRecord> {
  return prisma.$transaction(async (tx) => {
    const bus = await tx.bus.findFirst({ where: { id: input.busId, agencyId: ctx.agencyId } });
    if (!bus) throw notFound('Bus');
    await putInMaintenance(tx, bus);
    const record = await tx.maintenanceRecord.create({
      data: { busId: bus.id, type: input.type, description: input.description, cost: input.cost, reportedById: ctx.employeeId },
      include: { bus: { select: { plateNumber: true } } },
    });
    if (input.cost > 0)
      await finance.recordExpense(tx, {
        agencyId: ctx.agencyId,
        category: 'MAINTENANCE',
        amount: input.cost,
        description: `${bus.plateNumber} · ${input.description}`,
        recordedById: ctx.employeeId,
        busId: bus.id,
      });
    return toMaintenance(record, await blockedTrips(tx, bus.id));
  });
}

// POST /fleet/maintenance/:id/complete: the bus is ACTIVE again, its trips can be sold
export function completeMaintenance(id: string, input: CompleteMaintenanceInput, agencyId: string): Promise<MaintenanceRecord> {
  return prisma.$transaction(async (tx) => {
    const record = await tx.maintenanceRecord.findFirst({ where: { id, bus: { agencyId } }, include: { bus: true } });
    if (!record) throw notFound('Maintenance record');
    if (record.completedAt) throw conflict('This maintenance is already completed');
    if (input.odometerKm !== undefined && input.odometerKm < record.bus.odometerKm)
      throw badRequest(`The odometer cannot go down (now ${record.bus.odometerKm} km)`, { odometerKm: record.bus.odometerKm });

    // Conditional: a second click (or a second manager) cannot complete it twice
    const closed = await tx.maintenanceRecord.updateMany({ where: { id: record.id, completedAt: null }, data: { completedAt: new Date() } });
    if (closed.count === 0) throw conflict('This maintenance is already completed');
    await tx.bus.update({
      where: { id: record.busId },
      data: {
        status: 'ACTIVE',
        odometerKm: input.odometerKm,
        ...(input.nextServiceDue !== undefined ? { nextServiceDue: input.nextServiceDue ? new Date(input.nextServiceDue) : null } : {}),
      },
    });
    const done = await tx.maintenanceRecord.findUniqueOrThrow({ where: { id: record.id }, include: { bus: { select: { plateNumber: true } } } });
    return toMaintenance(done, 0);
  });
}

// ─────────────── Fuel ───────────────

const fuelInclude = {
  bus: { select: { plateNumber: true } },
  recordedBy: { select: { user: { select: { fullName: true, role: true } } } },
} satisfies Prisma.FuelLogInclude;

function toFuelRow(log: Prisma.FuelLogGetPayload<{ include: typeof fuelInclude }>): FuelLogRow {
  return {
    id: log.id,
    busId: log.busId,
    busPlate: log.bus.plateNumber,
    liters: log.liters,
    cost: log.cost,
    odometerKm: log.odometerKm,
    filledAt: log.filledAt.toISOString(),
    recordedBy: log.recordedBy.user.fullName,
    byDriver: log.recordedBy.user.role === 'DRIVER',
  };
}

// POST /fleet/fuel: fleet manager, or a driver for the bus of one of their current trips
export async function recordFuel(input: FuelInput, ctx: StaffContext & { isDriver: boolean }): Promise<FuelLogRow> {
  const bus = await findBus(input.busId, ctx.agencyId);
  if (ctx.isDriver) {
    const drives = await prisma.trip.count({ where: { busId: bus.id, driverId: ctx.employeeId, status: { in: ['SCHEDULED', 'BOARDING', 'DEPARTED'] } } });
    if (!drives) throw forbidden('You can only record fuel for the bus of your trip');
  }
  if (input.odometerKm < bus.odometerKm)
    throw badRequest(`The odometer cannot go down (now ${bus.odometerKm} km)`, { odometerKm: bus.odometerKm });

  return prisma.$transaction(async (tx) => {
    const log = await tx.fuelLog.create({
      data: { busId: bus.id, liters: input.liters, cost: input.cost, odometerKm: input.odometerKm, recordedById: ctx.employeeId },
      include: fuelInclude,
    });
    await tx.bus.update({ where: { id: bus.id }, data: { odometerKm: input.odometerKm } });
    await finance.recordExpense(tx, {
      agencyId: ctx.agencyId,
      category: 'FUEL',
      amount: input.cost,
      description: `${bus.plateNumber} · ${input.liters} L at ${input.odometerKm} km`,
      recordedById: ctx.employeeId,
      busId: bus.id,
    });
    return toFuelRow(log);
  });
}

// ─────────────── Driver on the road ───────────────

const ON_THE_ROAD: Prisma.TripWhereInput['status'] = { in: ['BOARDING', 'DEPARTED'] };

// The trip, only if this driver drives it (another agency's trip is "not found")
async function myTrip(tripId: string, ctx: StaffContext) {
  const trip = await prisma.trip.findFirst({ where: { id: tripId, agencyId: ctx.agencyId }, include: { bus: true } });
  if (!trip) throw notFound('Trip');
  if (trip.driverId !== ctx.employeeId) throw forbidden('This is not your trip');
  return trip;
}

// POST /fleet/breakdowns: the bus goes IN_MAINTENANCE at once (its next trips stop selling), the fleet
// manager sees an open BREAKDOWN record and completes it after the repair (with the cost then known).
export async function reportBreakdown(input: BreakdownInput, ctx: StaffContext): Promise<MaintenanceRecord> {
  const trip = await myTrip(input.tripId, ctx);
  if (!['SCHEDULED', 'BOARDING', 'DEPARTED'].includes(trip.status)) throw badRequest('This trip is already finished or cancelled');
  const gps = input.lat !== undefined && input.lng !== undefined;

  return prisma.$transaction(async (tx) => {
    await putInMaintenance(tx, trip.bus);
    const record = await tx.maintenanceRecord.create({
      data: {
        busId: trip.busId,
        type: 'BREAKDOWN',
        description: gps ? `${input.description} (GPS ${input.lat!.toFixed(5)}, ${input.lng!.toFixed(5)})` : input.description,
        reportedById: ctx.employeeId,
      },
      include: { bus: { select: { plateNumber: true } } },
    });
    // Where the bus stopped: the live map shows it there
    if (gps) await tx.trip.update({ where: { id: trip.id }, data: { lastLat: input.lat, lastLng: input.lng, lastLocationAt: new Date() } });
    return toMaintenance(record, await blockedTrips(tx, trip.busId));
  });
}

// POST /fleet/trips/:tripId/location: the driver's phone, every 30 s while the trip is on the road
export async function saveLocation(tripId: string, input: LocationInput, ctx: StaffContext): Promise<LocationSaved> {
  const trip = await myTrip(tripId, ctx);
  if (trip.status !== 'BOARDING' && trip.status !== 'DEPARTED') throw conflict('Location is shared only while the trip is boarding or on the road');
  const at = new Date();
  await prisma.trip.update({ where: { id: trip.id }, data: { lastLat: input.lat, lastLng: input.lng, lastLocationAt: at } });
  return { tripId: trip.id, lat: input.lat, lng: input.lng, at: at.toISOString() };
}

// ─────────────── Live map ───────────────

const ON_BOARD_TICKET: Prisma.TicketWhereInput = { status: { in: ['PAID', 'BOARDED'] } };
const ON_BOARD_PARCEL: Prisma.ParcelWhereInput = { status: { in: ['LOADED', 'IN_TRANSIT'] } };

// GET /fleet/live: buses boarding or on the road, couriers out for delivery
export async function live(agencyId: string, now = new Date()): Promise<LiveMap> {
  const [trips, holders] = await Promise.all([
    prisma.trip.findMany({
      where: { agencyId, status: ON_THE_ROAD },
      include: {
        bus: { select: { plateNumber: true, capacity: true } },
        driver: { select: { user: { select: { fullName: true } } } },
        originBranch: { select: { city: true } },
        destinationBranch: { select: { city: true } },
        _count: { select: { tickets: { where: ON_BOARD_TICKET }, parcels: { where: ON_BOARD_PARCEL } } },
      },
      orderBy: { departureAt: 'asc' },
    }),
    prisma.parcel.groupBy({ by: ['currentHolderId'], where: { agencyId, status: 'OUT_FOR_DELIVERY', currentHolderId: { not: null } }, _count: true }),
  ]);
  return {
    buses: trips.map((t) => ({
      tripId: t.id,
      busPlate: t.bus.plateNumber,
      driverName: t.driver?.user.fullName ?? null,
      from: t.originBranch.city,
      to: t.destinationBranch.city,
      status: t.status as 'BOARDING' | 'DEPARTED',
      departureAt: t.departureAt.toISOString(),
      arrivalEta: t.arrivalEta.toISOString(),
      lat: t.lastLat,
      lng: t.lastLng,
      lastLocationAt: t.lastLocationAt?.toISOString() ?? null,
      late: t.status === 'DEPARTED' && t.arrivalEta < now,
      passengers: t._count.tickets,
      seats: t.bus.capacity,
      parcels: t._count.parcels,
    })),
    couriers: await liveCouriers(agencyId, holders, now),
  };
}

async function liveCouriers(agencyId: string, holders: { currentHolderId: string | null; _count: number }[], now: Date) {
  const ids = holders.flatMap((h) => (h.currentHolderId ? [h.currentHolderId] : []));
  const today = localStart(now, 'day');
  const [couriers, lastFixes, doneToday, cash] = await Promise.all([
    prisma.employee.findMany({ where: { id: { in: ids }, agencyId }, select: { id: true, user: { select: { fullName: true } }, branch: { select: { name: true } } } }),
    // Couriers do not stream their position: the last GPS saved with one of their handovers is the best we have
    prisma.parcelEvent.findMany({
      where: { actorId: { in: ids }, lat: { not: null }, lng: { not: null } },
      orderBy: { createdAt: 'desc' },
      distinct: ['actorId'],
      select: { actorId: true, lat: true, lng: true, createdAt: true },
    }),
    prisma.parcelEvent.groupBy({ by: ['actorId', 'type'], where: { actorId: { in: ids }, type: { in: ['DELIVERED', 'REFUSED'] }, createdAt: { gte: today } }, _count: true }),
    // Read only: the day's cash belongs to Finance (CashRemittance)
    prisma.cashRemittance.findMany({ where: { employeeId: { in: ids }, day: { gte: today }, status: 'OPEN' }, select: { employeeId: true, amountDue: true, amountRemitted: true } }),
  ]);
  const fixOf = new Map(lastFixes.map((f) => [f.actorId, f]));
  const outOf = new Map(holders.map((h) => [h.currentHolderId, h._count]));
  const done = (id: string, type: 'DELIVERED' | 'REFUSED') => doneToday.find((d) => d.actorId === id && d.type === type)?._count ?? 0;
  const cashOf = (id: string) => cash.filter((c) => c.employeeId === id).reduce((n, c) => n + c.amountDue - c.amountRemitted, 0);
  return couriers.map((c) => {
    const fix = fixOf.get(c.id);
    return {
      employeeId: c.id,
      name: c.user.fullName,
      parcelsOut: outOf.get(c.id) ?? 0,
      lat: fix?.lat ?? null,
      lng: fix?.lng ?? null,
      lastSeenAt: fix?.createdAt.toISOString() ?? null,
      branch: c.branch?.name ?? null,
      delivered: done(c.id, 'DELIVERED'),
      refused: done(c.id, 'REFUSED'),
      cashToRemit: cashOf(c.id),
    };
  });
}

// GET /fleet/live/couriers/:id: the courier's stops today, for the panel of the live map
export async function courierRoute(employeeId: string, agencyId: string, now = new Date()): Promise<CourierRoute> {
  const courier = await prisma.employee.findFirst({
    where: { id: employeeId, agencyId, user: { role: 'COURIER' } },
    select: { id: true, user: { select: { fullName: true, phone: true } }, branch: { select: { name: true } } },
  });
  if (!courier) throw notFound('Courier');
  const stop = { select: { trackingCode: true, receiverName: true, deliveryAddress: true } };
  const [events, pending] = await Promise.all([
    prisma.parcelEvent.findMany({
      where: { actorId: courier.id, type: { in: ['DELIVERED', 'REFUSED'] }, createdAt: { gte: localStart(now, 'day') } },
      include: { parcel: stop },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.parcel.findMany({ where: { agencyId, currentHolderId: courier.id, status: 'OUT_FOR_DELIVERY' }, ...stop, orderBy: { updatedAt: 'asc' } }),
  ]);
  return {
    employeeId: courier.id,
    name: courier.user.fullName,
    phone: courier.user.phone,
    branch: courier.branch?.name ?? null,
    stops: [
      ...events.map((e) => ({
        trackingCode: e.parcel.trackingCode,
        receiverName: e.parcel.receiverName,
        place: e.parcel.deliveryAddress,
        status: e.type as 'DELIVERED' | 'REFUSED',
        at: e.createdAt.toISOString(),
        note: e.type === 'REFUSED' ? e.note : null,
      })),
      ...pending.map((p) => ({ trackingCode: p.trackingCode, receiverName: p.receiverName, place: p.deliveryAddress, status: 'TO_DELIVER' as const, at: null, note: null })),
    ],
  };
}

// ─────────────── Fleet page: counters and the selected bus ───────────────

// Cameroon is UTC+1 all year: "this month" and "this year" start at local midnight
const CAMEROON_OFFSET_MS = 3_600_000;
function localStart(now: Date, unit: 'day' | 'month' | 'year'): Date {
  const local = new Date(now.getTime() + CAMEROON_OFFSET_MS);
  const month = unit === 'year' ? 0 : local.getUTCMonth();
  const day = unit === 'day' ? local.getUTCDate() : 1;
  return new Date(Date.UTC(local.getUTCFullYear(), month, day) - CAMEROON_OFFSET_MS);
}

// GET /fleet/stats: the counters and the tab numbers of the Fleet page
export async function stats(agencyId: string, now = new Date()): Promise<FleetStats> {
  const [buses, tripsBlocked, fuel] = await Promise.all([
    prisma.bus.findMany({ where: { agencyId }, select: { status: true, nextServiceDue: true, ...withFuel } }),
    prisma.trip.count({ where: { agencyId, bus: { status: 'IN_MAINTENANCE' }, ...UPCOMING_TRIP, departureAt: { gt: now } } }),
    prisma.fuelLog.aggregate({ where: { bus: { agencyId }, filledAt: { gte: localStart(now, 'month') } }, _sum: { cost: true } }),
  ]);
  const count = (status: Bus['status']) => buses.filter((b) => b.status === status).length;
  // A bus out of service is not serviced: it does not count as due
  const dueDates = buses.flatMap((b) => (b.status !== 'OUT_OF_SERVICE' && b.nextServiceDue ? [b.nextServiceDue] : []));
  const uses = buses.map((b) => fuelLitersPer100Km(b.fuelLogs)).filter((v): v is number => v !== null);
  return {
    total: buses.length,
    active: count('ACTIVE'),
    inMaintenance: count('IN_MAINTENANCE'),
    outOfService: count('OUT_OF_SERVICE'),
    tripsBlocked,
    serviceDue: dueDates.filter((d) => isServiceDueSoon(d, now)).length,
    serviceOverdue: dueDates.filter((d) => d < now).length,
    fuelThisMonth: {
      cost: fuel._sum.cost ?? 0,
      litersPer100Km: uses.length ? Math.round((uses.reduce((a, b) => a + b, 0) / uses.length) * 10) / 10 : null,
    },
  };
}

const FUEL_FILLS_SHOWN = 8;
const MAINTENANCE_SHOWN = 10;

// GET /fleet/buses/:id: everything the side panel shows for one bus
export async function busDetail(id: string, agencyId: string, now = new Date()): Promise<BusDetail> {
  const bus = await prisma.bus.findFirst({ where: { id, agencyId }, include: withFuel });
  if (!bus) throw notFound('Bus');
  const plate = { bus: { select: { plateNumber: true } } };
  const [open, records, fills, spent, blocked] = await Promise.all([
    prisma.maintenanceRecord.findFirst({ where: { busId: bus.id, completedAt: null }, include: plate }),
    prisma.maintenanceRecord.findMany({ where: { busId: bus.id }, include: plate, orderBy: { startedAt: 'desc' }, take: MAINTENANCE_SHOWN }),
    prisma.fuelLog.findMany({ where: { busId: bus.id }, include: fuelInclude, orderBy: { filledAt: 'desc' }, take: FUEL_FILLS_SHOWN }),
    // Read only: the expenses belong to Finance (fuel and repairs recorded through finance.recordExpense)
    prisma.expense.aggregate({ where: { agencyId, busId: bus.id, incurredAt: { gte: localStart(now, 'year') } }, _sum: { amount: true } }),
    bus.status === 'ACTIVE' ? 0 : blockedTrips(prisma, bus.id),
  ]);
  return {
    bus: toBusRow(bus),
    openMaintenance: open ? toMaintenance(open, blocked) : null,
    tripsBlocked: blocked,
    spentThisYear: spent._sum.amount ?? 0,
    fuelFills: fills.map(toFuelRow),
    maintenance: records.map((r) => toMaintenance(r, r.completedAt ? 0 : blocked)),
  };
}
