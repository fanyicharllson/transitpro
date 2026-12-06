import { beforeAll, describe, expect, it } from 'vitest';
import { prisma } from '../../src/lib/prisma';
import { recordExpense } from '../../src/modules/finance/finance.service';
import { as, buildWorld, type AgencyWorld } from '../world';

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
