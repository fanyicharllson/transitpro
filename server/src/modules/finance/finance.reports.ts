import type { Prisma } from '@prisma/client';
import type { FinancePeriod, FinanceSummary, Paginated, PaymentRow, RevenueReport, RevenueRow } from '@contracts/api-types';
import { prisma } from '../../lib/prisma';
import { badRequest } from '../../lib/http-error';
import { dayKey, periodRange, type FinanceContext } from './finance.service';
import type { PaymentsQuery, RevenueQuery } from './finance.schemas';

// Finance numbers (read only): the Finance page, the dashboard and the monthly report.
//
//   Revenue ........ tickets and parcel fees paid (SUCCEEDED) in the period, by the time they were paid.
//                    Cash on delivery belongs to the sender: it is not the agency's revenue.
//   Costs .......... the Expense rows (fuel and repairs from Fleet, salaries from HR, the rest from Finance).
//   Route / bus .... a bus's fuel and repairs are shared between its routes by the number of trips it drove.

const DAY_MS = 86_400_000;
const REVENUE: Prisma.PaymentWhereInput = { status: 'SUCCEEDED', purpose: { in: ['TICKET', 'PARCEL_FEE'] } };

const percent = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : null);

function row(key: string, label: string, ticketRevenue: number, parcelRevenue: number, costs: number, trips = 0): RevenueRow {
  const revenue = ticketRevenue + parcelRevenue;
  return { key, label, ticketRevenue, parcelRevenue, revenue, costs, margin: revenue - costs, marginPercent: percent(revenue - costs, revenue), trips };
}

// GET /finance/summary?period=
export async function summary(period: FinancePeriod, ctx: FinanceContext, now = new Date()): Promise<FinanceSummary> {
  const { from, to, prevFrom } = periodRange(period, now);
  const paid = (gte: Date, lt: Date): Prisma.PaymentWhereInput => ({ ...REVENUE, agencyId: ctx.agencyId, settledAt: { gte, lt } });
  const [byPurpose, previous, expenses, open] = await Promise.all([
    prisma.payment.groupBy({ by: ['purpose'], where: paid(from, to), _sum: { amount: true, platformFee: true }, _count: true }),
    prisma.payment.aggregate({ where: paid(prevFrom, from), _sum: { amount: true } }),
    prisma.expense.groupBy({ by: ['category'], where: { agencyId: ctx.agencyId, incurredAt: { gte: from, lt: to } }, _sum: { amount: true } }),
    openCash(ctx),
  ]);
  const of = (p: string) => byPurpose.find((g) => g.purpose === p);
  const ticketRevenue = of('TICKET')?._sum.amount ?? 0;
  const parcelRevenue = of('PARCEL_FEE')?._sum.amount ?? 0;
  const revenue = ticketRevenue + parcelRevenue;
  const cost = (c: string) => expenses.find((g) => g.category === c)?._sum.amount ?? 0;
  const total = expenses.reduce((n, g) => n + (g._sum.amount ?? 0), 0);
  const before = previous._sum.amount ?? 0;
  return {
    period,
    from: from.toISOString(),
    to: to.toISOString(),
    revenue,
    ticketRevenue,
    parcelRevenue,
    ticketsSold: of('TICKET')?._count ?? 0,
    changeVsPreviousPercent: before ? Math.round(((revenue - before) / before) * 100) : null,
    expenses: { total, fuel: cost('FUEL'), maintenance: cost('MAINTENANCE'), salary: cost('SALARY'), other: cost('OTHER') },
    margin: revenue - total,
    marginPercent: percent(revenue - total, revenue),
    platformFees: byPurpose.reduce((n, g) => n + (g._sum.platformFee ?? 0), 0),
    cashToHandIn: open,
  };
}

// Cash still to hand in (any day): the branch manager's branch, or the whole agency
async function openCash(ctx: FinanceContext) {
  const staff = ctx.role === 'BRANCH_MANAGER' ? await prisma.employee.findFirst({ where: { id: ctx.employeeId }, select: { branchId: true } }) : null;
  const rows = await prisma.cashRemittance.findMany({
    where: { status: 'OPEN', branch: { agencyId: ctx.agencyId }, ...(staff?.branchId ? { branchId: staff.branchId } : {}) },
    select: { employeeId: true, amountDue: true, amountRemitted: true },
  });
  return { amount: rows.reduce((n, r) => n + r.amountDue - r.amountRemitted, 0), people: new Set(rows.map((r) => r.employeeId)).size };
}

const paymentForRevenue = {
  ticket: { select: { trip: { select: { routeId: true, busId: true } } } },
  parcel: { select: { trip: { select: { routeId: true, busId: true } }, originBranch: { select: { city: true } }, destinationBranch: { select: { city: true } } } },
} satisfies Prisma.PaymentInclude;
type RevenuePayment = Prisma.PaymentGetPayload<{ include: typeof paymentForRevenue }>;

// GET /finance/revenue: per day, per route or per bus
const MAX_RANGE_MS = 366 * DAY_MS;

function revenueRange(query: RevenueQuery): { from: Date; to: Date } {
  if (query.period) return periodRange(query.period);
  if (!query.from || !query.to) throw badRequest('Give a period, or both from and to', { period: ['Give a period, or both from and to'] });
  const from = new Date(query.from);
  const to = new Date(query.to);
  if (to <= from || to.getTime() - from.getTime() > MAX_RANGE_MS) throw badRequest('to must be after from, at most one year later', { to: ['to must be after from, at most one year later'] });
  return { from, to };
}

export async function revenue(query: RevenueQuery, agencyId: string): Promise<RevenueReport> {
  const { from, to } = revenueRange(query);
  const [payments, expenses] = await Promise.all([
    prisma.payment.findMany({ where: { ...REVENUE, agencyId, settledAt: { gte: from, lt: to } }, include: paymentForRevenue }),
    prisma.expense.findMany({ where: { agencyId, incurredAt: { gte: from, lt: to } }, select: { amount: true, category: true, busId: true, incurredAt: true } }),
  ]);
  const base = { from: from.toISOString(), to: to.toISOString(), groupBy: query.groupBy };
  if (query.groupBy === 'day') return { ...base, rows: byDay(from, to, payments, expenses) };
  const trips = await prisma.trip.findMany({ where: { agencyId, departureAt: { gte: from, lt: to }, status: { not: 'CANCELLED' } }, select: { routeId: true, busId: true } });
  return { ...base, rows: query.groupBy === 'route' ? await byRoute(agencyId, payments, expenses, trips) : await byBus(agencyId, payments, expenses, trips) };
}

const split = (payments: RevenuePayment[]) => ({
  tickets: payments.filter((p) => p.purpose === 'TICKET').reduce((n, p) => n + p.amount, 0),
  parcels: payments.filter((p) => p.purpose === 'PARCEL_FEE').reduce((n, p) => n + p.amount, 0),
});

const MAX_DAYS = 62;

function byDay(from: Date, to: Date, payments: RevenuePayment[], expenses: { amount: number; incurredAt: Date }[]): RevenueRow[] {
  const days = Math.min(MAX_DAYS, Math.ceil((to.getTime() - from.getTime()) / DAY_MS));
  return Array.from({ length: days }, (_, i) => {
    const key = dayKey(new Date(from.getTime() + i * DAY_MS));
    const { tickets, parcels } = split(payments.filter((p) => p.settledAt && dayKey(p.settledAt) === key));
    const costs = expenses.filter((e) => dayKey(e.incurredAt) === key).reduce((n, e) => n + e.amount, 0);
    const label = new Date(`${key}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
    return row(key, label, tickets, parcels, costs);
  });
}

type Trip = { routeId: string; busId: string };
type Cost = { amount: number; category: string; busId: string | null };

// Fuel and repairs of each bus (the costs a route or a bus can be blamed for)
function busCosts(expenses: Cost[]): Map<string, number> {
  const costs = new Map<string, number>();
  for (const e of expenses) if (e.busId && (e.category === 'FUEL' || e.category === 'MAINTENANCE')) costs.set(e.busId, (costs.get(e.busId) ?? 0) + e.amount);
  return costs;
}

async function byRoute(agencyId: string, payments: RevenuePayment[], expenses: Cost[], trips: Trip[]): Promise<RevenueRow[]> {
  const routes = await prisma.route.findMany({ where: { agencyId }, select: { id: true, originCity: true, destinationCity: true } });
  // A parcel not loaded on a trip yet counts for the route between its two cities
  const byCities = new Map(routes.map((r) => [`${r.originCity}|${r.destinationCity}`, r.id]));
  const routeOf = (p: RevenuePayment) =>
    p.ticket?.trip.routeId ?? p.parcel?.trip?.routeId ?? (p.parcel ? byCities.get(`${p.parcel.originBranch.city}|${p.parcel.destinationBranch.city}`) : undefined);
  const costs = busCosts(expenses);
  const tripsOfBus = (busId: string) => trips.filter((t) => t.busId === busId).length;
  return routes
    .map((r) => {
      const { tickets, parcels } = split(payments.filter((p) => routeOf(p) === r.id));
      const routeTrips = trips.filter((t) => t.routeId === r.id);
      // Each trip of the route carries its share of its bus's fuel and repairs
      const cost = routeTrips.reduce((n, t) => n + (costs.get(t.busId) ?? 0) / tripsOfBus(t.busId), 0);
      return row(r.id, `${r.originCity} → ${r.destinationCity}`, tickets, parcels, Math.round(cost), routeTrips.length);
    })
    .sort((x, y) => y.revenue - x.revenue);
}

async function byBus(agencyId: string, payments: RevenuePayment[], expenses: Cost[], trips: Trip[]): Promise<RevenueRow[]> {
  const buses = await prisma.bus.findMany({ where: { agencyId }, select: { id: true, plateNumber: true } });
  const busOf = (p: RevenuePayment) => p.ticket?.trip.busId ?? p.parcel?.trip?.busId;
  const costs = busCosts(expenses);
  return buses
    .map((b) => {
      const { tickets, parcels } = split(payments.filter((p) => busOf(p) === b.id));
      return row(b.id, b.plateNumber, tickets, parcels, costs.get(b.id) ?? 0, trips.filter((t) => t.busId === b.id).length);
    })
    .sort((x, y) => y.revenue - x.revenue);
}

const paymentInclude = {
  ticket: { select: { seatNumber: true, trip: { select: { originBranch: { select: { city: true } }, destinationBranch: { select: { city: true } } } } } },
  parcel: { select: { trackingCode: true } },
  cashEntries: { take: 1, select: { remittance: { select: { branch: { select: { name: true } } } } } },
} satisfies Prisma.PaymentInclude;

// "677 •• •• 90": enough to recognise the number, not enough to copy it
export function maskPhone(phone: string | null): string {
  const d = (phone ?? '').replace(/\D/g, '').replace(/^237/, '');
  return d.length >= 5 ? `${d.slice(0, 3)} •• •• ${d.slice(-2)}` : 'Mobile Money';
}

function toPaymentRow(p: Prisma.PaymentGetPayload<{ include: typeof paymentInclude }>): PaymentRow {
  const code = p.parcel?.trackingCode ?? '';
  const labels: Record<PaymentRow['purpose'], string> = {
    TICKET: p.ticket ? `Ticket · ${p.ticket.trip.originBranch.city} → ${p.ticket.trip.destinationBranch.city} · seat ${p.ticket.seatNumber}` : 'Ticket',
    PARCEL_FEE: `Parcel fee · ${code}`,
    COD_COLLECTION: `Cash on delivery · ${code}`,
    SUBSCRIPTION: 'TransitPro subscription',
  };
  const branch = p.cashEntries[0]?.remittance.branch.name;
  const cash = branch ? `${branch} counter` : 'Cash';
  return {
    id: p.id,
    purpose: p.purpose,
    method: p.method,
    status: p.status,
    amount: p.amount,
    label: labels[p.purpose],
    detail: p.method === 'CASH' ? cash : maskPhone(p.payerPhone),
    at: (p.settledAt ?? p.createdAt).toISOString(),
  };
}

// GET /finance/payments: newest first
export async function payments(query: PaymentsQuery, agencyId: string): Promise<Paginated<PaymentRow>> {
  const where: Prisma.PaymentWhereInput = {
    agencyId,
    ...(query.status ? { status: query.status } : {}),
    ...(query.method ? { method: query.method } : {}),
    ...(query.purpose ? { purpose: query.purpose } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.payment.findMany({ where, include: paymentInclude, orderBy: { createdAt: 'desc' }, skip: (query.page - 1) * query.limit, take: query.limit }),
    prisma.payment.count({ where }),
  ]);
  return { items: items.map(toPaymentRow), page: query.page, limit: query.limit, total };
}
