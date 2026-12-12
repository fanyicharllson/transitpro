import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma';
import { badRequest, notFound } from '../../lib/http-error';
import { revenue } from './finance.reports';
import { dayKey } from './finance.service';
import { finish, header, kpis, newDoc, note, pairs, section, table, type Doc } from './finance.pdf';

// The monthly reports (Web · Reports): real PDFs made on the server from what is already recorded.
// One month in Cameroon time; all branches, or one branch for the cash, the parcels and the staff
// (routes and buses always cover the whole agency: a bus drives for every branch).

export const REPORT_KINDS = ['monthly', 'cash', 'buses', 'parcels', 'staff'] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

const OFFSET = 3_600_000; // Cameroon: UTC+1
const num = new Intl.NumberFormat('en-US');
const fcfa = (n: number) => num.format(Math.round(n));
const short = (n: number) => (Math.abs(n) >= 1_000_000 ? `${+(n / 1_000_000).toFixed(2)}M` : fcfa(n));
const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '-');

interface Scope {
  agencyId: string;
  agencyLine: string; // "ÉTOILE VOYAGES · RC/DLA/2019/B/0001"
  branchId: string | null;
  branchName: string | null;
  from: Date;
  to: Date;
  prevFrom: Date;
  monthName: string; // "November 2026"
}

// "2026-11" → the month's range; a month that has not started yet is refused
export function monthRange(month: string, now = new Date()) {
  const [y, m] = month.split('-').map(Number);
  const at = (mm: number) => new Date(Date.UTC(y, mm - 1, 1) - OFFSET);
  const range = { from: at(m), to: at(m + 1), prevFrom: at(m - 1) };
  if (range.from > now) throw badRequest('This month has not started yet', { month: ['This month has not started yet'] });
  return range;
}

async function scope(agencyId: string, month: string, branchId?: string): Promise<Scope> {
  const [agency, branch] = await Promise.all([
    prisma.agency.findUniqueOrThrow({ where: { id: agencyId }, select: { name: true, rccmNumber: true } }),
    branchId ? prisma.branch.findFirst({ where: { id: branchId, agencyId }, select: { id: true, name: true, city: true } }) : null,
  ]);
  if (branchId && !branch) throw notFound('Branch');
  const range = monthRange(month);
  return {
    agencyId,
    agencyLine: [agency.name, agency.rccmNumber].filter(Boolean).join(' · '),
    branchId: branch?.id ?? null,
    branchName: branch ? `${branch.city} · ${branch.name}` : null,
    ...range,
    monthName: new Date(range.from.getTime() + OFFSET).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
  };
}

const made = (s: Scope) => `${s.branchName ?? 'All branches'} · made on ${new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Douala' })} by TransitPro`;
const FOOTER = 'Amounts in FCFA. Mobile Money through Notch Pay; TransitPro commission on every sale.';
const inMonth = (s: Scope) => ({ gte: s.from, lt: s.to });

// ─────────────── The numbers ───────────────

async function money(s: Scope) {
  const paid = (gte: Date, lt: Date): Prisma.PaymentWhereInput => ({ agencyId: s.agencyId, status: 'SUCCEEDED', purpose: { in: ['TICKET', 'PARCEL_FEE'] }, settledAt: { gte, lt } });
  const [now, before, costs] = await Promise.all([
    prisma.payment.aggregate({ where: paid(s.from, s.to), _sum: { amount: true, platformFee: true } }),
    prisma.payment.aggregate({ where: paid(s.prevFrom, s.from), _sum: { amount: true } }),
    prisma.expense.aggregate({ where: { agencyId: s.agencyId, category: { in: ['FUEL', 'MAINTENANCE'] }, incurredAt: inMonth(s) }, _sum: { amount: true } }),
  ]);
  return { revenue: now._sum.amount ?? 0, previous: before._sum.amount ?? 0, fees: now._sum.platformFee ?? 0, fuelAndRepairs: costs._sum.amount ?? 0 };
}

const remittanceWhere = (s: Scope): Prisma.CashRemittanceWhereInput => ({ branch: { agencyId: s.agencyId }, day: inMonth(s), ...(s.branchId ? { branchId: s.branchId } : {}) });

async function cash(s: Scope) {
  const days = await prisma.cashRemittance.findMany({
    where: remittanceWhere(s),
    include: { employee: { select: { jobTitle: true, user: { select: { fullName: true } } } }, branch: { select: { name: true } } },
    orderBy: [{ day: 'asc' }, { amountDue: 'desc' }],
  });
  const closed = days.filter((d) => d.status !== 'OPEN');
  const short = closed.filter((d) => d.status === 'SHORT');
  return {
    days,
    closed: closed.length,
    open: days.length - closed.length,
    settled: closed.length - short.length,
    shortDays: short.length,
    shortAmount: short.reduce((n, d) => n + d.amountDue - d.amountRemitted, 0),
    taken: days.reduce((n, d) => n + d.amountDue, 0),
    handedIn: closed.reduce((n, d) => n + d.amountRemitted, 0),
  };
}

async function parcels(s: Scope) {
  const parcel: Prisma.ParcelWhereInput = { agencyId: s.agencyId, ...(s.branchId ? { OR: [{ originBranchId: s.branchId }, { destinationBranchId: s.branchId }] } : {}) };
  const events = (type: 'DELIVERED' | 'REFUSED' | 'HELD') => prisma.parcelEvent.count({ where: { type, createdAt: inMonth(s), parcel } });
  const [registered, delivered, refused, held, cod, claims] = await Promise.all([
    prisma.parcel.count({ where: { ...parcel, createdAt: inMonth(s) } }),
    events('DELIVERED'),
    events('REFUSED'),
    events('HELD'),
    prisma.payment.aggregate({ where: { agencyId: s.agencyId, purpose: 'COD_COLLECTION', status: 'SUCCEEDED', settledAt: inMonth(s), parcel }, _sum: { amount: true } }),
    prisma.parcelClaim.findMany({ where: { createdAt: inMonth(s), parcel }, include: { parcel: { select: { trackingCode: true } } }, orderBy: { createdAt: 'asc' } }),
  ]);
  return { registered, delivered, refused, held, cod: cod._sum.amount ?? 0, claims };
}

// ─────────────── The reports ───────────────

async function monthly(doc: Doc, s: Scope) {
  const [m, c, p, routes] = await Promise.all([money(s), cash(s), parcels(s), revenue({ from: s.from.toISOString(), to: s.to.toISOString(), groupBy: 'route' }, s.agencyId)]);
  const prevName = new Date(s.prevFrom.getTime() + OFFSET).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
  const change = m.previous ? Math.round(((m.revenue - m.previous) / m.previous) * 100) : null;
  const sign = change !== null && change > 0 ? '+' : '';
  const revenueNote = change === null ? `no sale in ${prevName}` : `${sign}${change}% vs ${prevName}`;
  header(doc, s.agencyLine, `Monthly report · ${s.monthName}`, made(s));
  kpis(doc, [
    { label: 'Revenue', value: short(m.revenue), note: revenueNote, tone: change !== null && change < 0 ? 'red' : 'green' },
    { label: 'Fuel + repairs', value: short(m.fuelAndRepairs), note: `${pct(m.fuelAndRepairs, m.revenue)} of revenue` },
    { label: 'TransitPro fees', value: short(m.fees), note: 'on every sale' },
    { label: 'Cash short', value: fcfa(c.shortAmount), note: `${c.shortDays} days out of ${c.closed}`, tone: c.shortAmount ? 'red' : 'green' },
  ]);
  section(doc, 'Revenue and margin per route');
  const rows = routes.rows.filter((r) => r.revenue || r.trips);
  const sum = (k: 'trips' | 'revenue' | 'costs') => rows.reduce((n, r) => n + r[k], 0);
  table(
    doc,
    [{ title: 'Route', width: 3 }, { title: 'Trips', width: 1, align: 'right' }, { title: 'Revenue', width: 1.4, align: 'right' }, { title: 'Fuel + repairs', width: 1.6, align: 'right' }, { title: 'Margin', width: 1.2, align: 'right' }],
    [
      ...rows.map((r) => ({ cells: [r.label, fcfa(r.trips), short(r.revenue), short(r.costs), r.marginPercent === null ? '-' : `${r.marginPercent}%`], tone: [undefined, undefined, undefined, undefined, r.marginPercent !== null && r.marginPercent < 30 ? ('red' as const) : undefined] })),
      { cells: ['Total', fcfa(sum('trips')), short(sum('revenue')), short(sum('costs')), pct(sum('revenue') - sum('costs'), sum('revenue'))], bold: true },
    ],
  );
  if (rows.length === 0) note(doc, 'No trip and no sale on a route this month.');
  pairs(
    doc,
    { title: 'Parcels', rows: [['Registered', fcfa(p.registered)], ['Delivered with the code', fcfa(p.delivered)], ['Refused (claims)', fcfa(p.refused)], ['Put on hold (weight)', fcfa(p.held)], ['Cash on delivery collected', short(p.cod)]] },
    {
      title: 'Cash handed in',
      rows: [['Days closed', fcfa(c.closed)], ['Settled', fcfa(c.settled), 'green'], ['Short', `${c.shortDays} · ${fcfa(c.shortAmount)}`, c.shortDays ? 'red' : undefined], ['Cash taken', short(c.taken)], ['Handed in', short(c.handedIn)]],
    },
  );
  if (c.open) note(doc, `${c.open} days of cash were still open when this report was made: they are in "Cash taken", not in "Handed in".`);
}

async function cashReport(doc: Doc, s: Scope) {
  const c = await cash(s);
  header(doc, s.agencyLine, `Cash handed in · ${s.monthName}`, made(s));
  kpis(doc, [
    { label: 'Cash taken', value: short(c.taken), note: `${c.days.length} days of cash` },
    { label: 'Handed in', value: short(c.handedIn), note: `${c.closed} days closed` },
    { label: 'Short', value: fcfa(c.shortAmount), note: `${c.shortDays} days`, tone: c.shortAmount ? 'red' : 'green' },
    { label: 'Still open', value: fcfa(c.open), note: 'days not closed', tone: c.open ? 'red' : undefined },
  ]);
  section(doc, 'Every day, per person');
  const status = { OPEN: 'Open', SETTLED: 'Settled', SHORT: 'Short' } as const;
  table(
    doc,
    [{ title: 'Day', width: 1.1 }, { title: 'Person', width: 2 }, { title: 'Branch', width: 1.1 }, { title: 'Due', width: 1.1, align: 'right' }, { title: 'Handed in', width: 1.1, align: 'right' }, { title: 'Status', width: 0.9 }, { title: 'Note', width: 2 }],
    c.days.map((d) => ({
      cells: [dayKey(d.day), `${d.employee.user.fullName} (${d.employee.jobTitle})`, d.branch.name, fcfa(d.amountDue), d.status === 'OPEN' ? '-' : fcfa(d.amountRemitted), status[d.status], d.note ?? ''],
      tone: [undefined, undefined, undefined, undefined, d.status === 'SHORT' ? ('red' as const) : undefined, d.status === 'SHORT' ? ('red' as const) : undefined, undefined],
    })),
  );
  if (c.days.length === 0) note(doc, 'Nobody took cash this month.');
}

async function busesReport(doc: Doc, s: Scope) {
  const [byBus, fuel, repairs] = await Promise.all([
    revenue({ from: s.from.toISOString(), to: s.to.toISOString(), groupBy: 'bus' }, s.agencyId),
    prisma.fuelLog.groupBy({ by: ['busId'], where: { bus: { agencyId: s.agencyId }, filledAt: inMonth(s) }, _sum: { liters: true, cost: true } }),
    prisma.expense.groupBy({ by: ['busId'], where: { agencyId: s.agencyId, category: 'MAINTENANCE', incurredAt: inMonth(s) }, _sum: { amount: true } }),
  ]);
  header(doc, s.agencyLine, `Buses · ${s.monthName}`, `${made(s)} · every bus of the agency`);
  const liters = fuel.reduce((n, f) => n + (f._sum.liters ?? 0), 0);
  kpis(doc, [
    { label: 'Buses', value: fcfa(byBus.rows.length), note: `${byBus.rows.reduce((n, r) => n + r.trips, 0)} trips` },
    { label: 'Fuel', value: `${fcfa(liters)} L`, note: `${short(fuel.reduce((n, f) => n + (f._sum.cost ?? 0), 0))} FCFA` },
    { label: 'Repairs', value: short(repairs.reduce((n, r) => n + (r._sum.amount ?? 0), 0)), note: 'FCFA' },
    { label: 'Revenue', value: short(byBus.rows.reduce((n, r) => n + r.revenue, 0)), note: 'tickets and loaded parcels' },
  ]);
  section(doc, 'Fuel, repairs and revenue per bus');
  table(
    doc,
    [{ title: 'Bus', width: 1.4 }, { title: 'Trips', width: 0.8, align: 'right' }, { title: 'Revenue', width: 1.2, align: 'right' }, { title: 'Fuel (L)', width: 1, align: 'right' }, { title: 'Fuel cost', width: 1.2, align: 'right' }, { title: 'Repairs', width: 1.2, align: 'right' }, { title: 'Margin', width: 1, align: 'right' }],
    byBus.rows.map((r) => {
      const f = fuel.find((x) => x.busId === r.key);
      const rep = repairs.find((x) => x.busId === r.key)?._sum.amount ?? 0;
      return {
        cells: [r.label, fcfa(r.trips), short(r.revenue), fcfa(f?._sum.liters ?? 0), short(f?._sum.cost ?? 0), short(rep), r.marginPercent === null ? '-' : `${r.marginPercent}%`],
        tone: [undefined, undefined, undefined, undefined, undefined, undefined, r.marginPercent !== null && r.marginPercent < 30 ? ('red' as const) : undefined],
      };
    }),
  );
}

async function parcelsReport(doc: Doc, s: Scope) {
  const p = await parcels(s);
  header(doc, s.agencyLine, `Parcels and claims · ${s.monthName}`, made(s));
  kpis(doc, [
    { label: 'Registered', value: fcfa(p.registered), note: 'parcels' },
    { label: 'Delivered', value: fcfa(p.delivered), note: 'with the receiver code', tone: 'green' },
    { label: 'Refused', value: fcfa(p.refused), note: 'claims opened', tone: p.refused ? 'red' : undefined },
    { label: 'On hold', value: fcfa(p.held), note: 'weight or wrong codes', tone: p.held ? 'red' : undefined },
  ]);
  note(doc, `Cash on delivery collected for senders: ${fcfa(p.cod)} FCFA.`);
  section(doc, 'Claims');
  const status: Record<string, string> = { OPEN: 'Open', INVESTIGATING: 'Investigating', RESOLVED: 'Resolved', REJECTED: 'Rejected' };
  table(
    doc,
    [{ title: 'Opened', width: 1 }, { title: 'Parcel', width: 1.4 }, { title: 'Reason', width: 4 }, { title: 'Status', width: 1.2 }],
    p.claims.map((c) => ({ cells: [dayKey(c.createdAt), c.parcel.trackingCode, c.reason, status[c.status] ?? c.status] })),
  );
  if (p.claims.length === 0) note(doc, 'No claim this month.');
}

async function staffReport(doc: Doc, s: Scope) {
  const employees = await prisma.employee.findMany({
    where: { agencyId: s.agencyId, ...(s.branchId ? { branchId: s.branchId } : {}) },
    select: {
      id: true,
      jobTitle: true,
      user: { select: { fullName: true } },
      branch: { select: { name: true } },
      _count: { select: { drivenTrips: { where: { departureAt: inMonth(s), status: { not: 'CANCELLED' } } } } },
    },
    orderBy: { user: { fullName: 'asc' } },
  });
  const ids = employees.map((e) => e.id);
  const [events, short] = await Promise.all([
    prisma.parcelEvent.groupBy({ by: ['actorId', 'type'], where: { actorId: { in: ids }, type: { in: ['DELIVERED', 'REFUSED'] }, createdAt: inMonth(s) }, _count: true }),
    prisma.cashRemittance.findMany({ where: { employeeId: { in: ids }, status: 'SHORT', day: inMonth(s) }, select: { employeeId: true, amountDue: true, amountRemitted: true } }),
  ]);
  const count = (id: string, type: string) => events.find((e) => e.actorId === id && e.type === type)?._count ?? 0;
  const shortOf = (id: string) => short.filter((r) => r.employeeId === id).reduce((n, r) => n + r.amountDue - r.amountRemitted, 0);
  header(doc, s.agencyLine, `Staff · ${s.monthName}`, made(s));
  section(doc, 'Trips driven, deliveries and cash shortfalls');
  table(
    doc,
    [{ title: 'Person', width: 2 }, { title: 'Job', width: 1.4 }, { title: 'Branch', width: 1 }, { title: 'Trips', width: 0.8, align: 'right' }, { title: 'Delivered', width: 1, align: 'right' }, { title: 'Refused', width: 0.9, align: 'right' }, { title: 'Cash short', width: 1.1, align: 'right' }],
    employees.map((e) => {
      const gap = shortOf(e.id);
      return {
        cells: [e.user.fullName, e.jobTitle, e.branch?.name ?? '-', fcfa(e._count.drivenTrips), fcfa(count(e.id, 'DELIVERED')), fcfa(count(e.id, 'REFUSED')), gap ? fcfa(gap) : '-'],
        tone: [undefined, undefined, undefined, undefined, undefined, undefined, gap ? ('red' as const) : undefined],
      };
    }),
  );
}

const BUILD: Record<ReportKind, (doc: Doc, s: Scope) => Promise<void>> = { monthly, cash: cashReport, buses: busesReport, parcels: parcelsReport, staff: staffReport };
const TITLE: Record<ReportKind, string> = { monthly: 'Monthly report', cash: 'Cash handed in', buses: 'Buses', parcels: 'Parcels and claims', staff: 'Staff' };

// GET /finance/reports/:kind?month=&branchId= → the PDF bytes and a file name
export async function reportPdf(kind: ReportKind, month: string, agencyId: string, branchId?: string): Promise<{ pdf: Buffer; fileName: string }> {
  const s = await scope(agencyId, month, branchId);
  const doc = newDoc(`${TITLE[kind]} · ${s.monthName}`);
  await BUILD[kind](doc, s);
  return { pdf: await finish(doc, FOOTER), fileName: `transitpro-${kind}-${month}.pdf` };
}
