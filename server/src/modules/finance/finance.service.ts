import type { Prisma, Role } from '@prisma/client';
import type { ExpenseList, ExpenseRow, FinancePeriod, MyCash, RemittanceDay, RemittanceRow } from '@contracts/api-types';
import { prisma } from '../../lib/prisma';
import { badRequest, conflict, forbidden, notFound } from '../../lib/http-error';
import * as payouts from '../payouts/payouts.service';
import type { CloseRemittanceInput, CreateExpenseInput, ExpensesQuery } from './finance.schemas';

// Owner: Ngwese Fidel (Finance & Reporting), after Sweet.
//
// Other modules NEVER write Payment / Escrow / Expense rows themselves. They call
// these functions. That is how a sale in Booking or Parcels "posts to Finance".
// Each function takes the caller's transaction client (tx) so the payment is saved
// in the same database transaction as the ticket or parcel.
//
// holdInEscrow, releaseEscrowForParcel and refundEscrowForParcel were built by the Lead for
// the Parcels module (Nov 2026). Sweet: keep their signatures, extend them freely.

export type Tx = Prisma.TransactionClient;

// Taking money (cash or Mobile Money) is in modules/payments/payments.service.ts:
//   payments.create(tx, {...}) inside the module's transaction, then payments.start(id) after it.

// Cash on delivery: the receiver's money is held by the platform until the receiver
// confirms with the delivery code (release) or refuses the parcel (refund).
export async function holdInEscrow(
  tx: Tx,
  input: { paymentId: string; parcelId: string; amount: number; beneficiaryPhone: string },
) {
  return tx.escrow.create({ data: { ...input, status: 'HELD' } });
}

// Called by Parcels when the receiver's code is correct: the money goes to the sender.
//   paid by Mobile Money → TransitPro holds it: a transfer to the sender's number is queued (Payouts sends it)
//   paid in cash         → the cash is at the branch: the sender collects it at the counter
export async function releaseEscrowForParcel(tx: Tx, parcelId: string) {
  const escrow = await tx.escrow.findUnique({
    where: { parcelId },
    include: { payment: { select: { method: true } }, parcel: { select: { agencyId: true, senderName: true } } },
  });
  if (!escrow) return null; // no cash on delivery for this parcel
  if (escrow.status !== 'HELD') throw badRequest('The cash-on-delivery money is not held any more');
  const released = await tx.escrow.update({ where: { id: escrow.id }, data: { status: 'RELEASED', releasedAt: new Date() } });
  if (escrow.payment.method !== 'CASH') {
    await payouts.queueCodToSender(tx, {
      escrowId: escrow.id,
      agencyId: escrow.parcel.agencyId,
      amount: escrow.amount,
      phone: escrow.beneficiaryPhone,
      senderName: escrow.parcel.senderName,
    });
  }
  return released;
}

// Called by Parcels when the receiver refuses: the money goes back to the receiver.
// Paid in cash: the staff member who gives the cash back (returnedBy) has that much less to hand in today.
export async function refundEscrowForParcel(tx: Tx, parcelId: string, returnedBy?: CashHolder) {
  const escrow = await tx.escrow.findUnique({ where: { parcelId }, include: { payment: { select: { method: true, purpose: true } } } });
  if (!escrow || escrow.status !== 'HELD') return null;
  await tx.payment.update({ where: { id: escrow.paymentId }, data: { status: 'REFUNDED' } });
  if (escrow.payment.method === 'CASH' && returnedBy)
    await addCash(tx, returnedBy, { paymentId: escrow.paymentId, purpose: escrow.payment.purpose, amount: -escrow.amount });
  return tx.escrow.update({ where: { id: escrow.id }, data: { status: 'REFUNDED' } });
}

// ─────────────── Cash each staff member must hand in (CashRemittance) ───────────────
//
// Every cash amount a staff member takes (ticket, parcel fee, cash on delivery) is added to their day:
// one OPEN CashRemittance per person and day (Cameroon time), with one CashEntry per amount.
// The branch manager counts the cash and closes the day: SETTLED, or SHORT with a note. A closed day is never
// changed: cash taken later the same day opens a new OPEN row.

export interface CashHolder {
  employeeId: string;
  branchId: string; // the branch where the cash is handed in
}

const CAMEROON_OFFSET_MS = 3_600_000; // UTC+1 all year

// Midnight of the Cameroon day of `at`, as a Date
export function cameroonDay(at = new Date()): Date {
  const local = new Date(at.getTime() + CAMEROON_OFFSET_MS);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - CAMEROON_OFFSET_MS);
}

async function addCash(tx: Tx, holder: CashHolder, entry: { paymentId: string; purpose: Prisma.CashEntryCreateManyInput['purpose']; amount: number }) {
  const day = cameroonDay();
  // One sale at a time per person: two cash sales at the same moment cannot open two days
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${holder.employeeId}))`;
  const open =
    (await tx.cashRemittance.findFirst({ where: { employeeId: holder.employeeId, day, status: 'OPEN' }, select: { id: true } })) ??
    (await tx.cashRemittance.create({ data: { employeeId: holder.employeeId, branchId: holder.branchId, day, amountDue: 0 }, select: { id: true } }));
  await tx.cashEntry.create({ data: { remittanceId: open.id, ...entry } });
  await tx.cashRemittance.update({ where: { id: open.id }, data: { amountDue: { increment: entry.amount } } });
}

// Called by Payments (payments.create) when a payment is taken in cash by a staff member
export async function recordCashTaken(tx: Tx, holder: CashHolder, payment: { id: string; purpose: Prisma.CashEntryCreateManyInput['purpose']; amount: number }) {
  if (!Number.isInteger(payment.amount) || payment.amount <= 0) throw badRequest('Cash taken is a whole amount of FCFA above 0');
  await addCash(tx, holder, { paymentId: payment.id, purpose: payment.purpose, amount: payment.amount });
}

// Called by Fleet (fuel, repairs) and HR (salaries), inside the caller's transaction: if the expense cannot be
// saved, the fuel fill or the repair is not saved either. The bus and the branch must belong to the same agency.
export async function recordExpense(
  tx: Tx,
  input: { agencyId: string; category: 'FUEL' | 'MAINTENANCE' | 'SALARY' | 'OTHER'; amount: number; description: string; recordedById: string; busId?: string; branchId?: string },
) {
  if (!Number.isInteger(input.amount) || input.amount <= 0) throw badRequest('An expense is a whole amount of FCFA above 0');
  const [bus, branch] = await Promise.all([
    input.busId ? tx.bus.findFirst({ where: { id: input.busId, agencyId: input.agencyId }, select: { id: true } }) : null,
    input.branchId ? tx.branch.findFirst({ where: { id: input.branchId, agencyId: input.agencyId }, select: { id: true } }) : null,
  ]);
  if (input.busId && !bus) throw badRequest('This bus is not in your agency');
  if (input.branchId && !branch) throw badRequest('This branch is not in your agency');
  return tx.expense.create({
    data: {
      agencyId: input.agencyId,
      category: input.category,
      amount: input.amount,
      description: input.description.slice(0, 300),
      recordedById: input.recordedById,
      busId: input.busId,
      branchId: input.branchId,
    },
  });
}

// ─────────────── Periods and the staff member asking ───────────────

const DAY_MS = 86_400_000;

// [from, to) of a period in Cameroon time, and the period just before it (for "+12% vs last week")
export function periodRange(period: FinancePeriod, now = new Date()) {
  const today = cameroonDay(now);
  if (period === 'today') return { from: today, to: new Date(today.getTime() + DAY_MS), prevFrom: new Date(today.getTime() - DAY_MS) };
  if (period === 'week') {
    const weekday = (new Date(today.getTime() + CAMEROON_OFFSET_MS).getUTCDay() + 6) % 7; // Monday = 0
    const from = new Date(today.getTime() - weekday * DAY_MS);
    return { from, to: new Date(from.getTime() + 7 * DAY_MS), prevFrom: new Date(from.getTime() - 7 * DAY_MS) };
  }
  const local = new Date(today.getTime() + CAMEROON_OFFSET_MS);
  const month = (m: number) => new Date(Date.UTC(local.getUTCFullYear(), m, 1) - CAMEROON_OFFSET_MS);
  return { from: month(local.getUTCMonth()), to: month(local.getUTCMonth() + 1), prevFrom: month(local.getUTCMonth() - 1) };
}

// "2026-12-07": the Cameroon day of a Date
export const dayKey = (at: Date) => new Date(at.getTime() + CAMEROON_OFFSET_MS).toISOString().slice(0, 10);
const dayFromKey = (key: string) => new Date(Date.parse(`${key}T00:00:00Z`) - CAMEROON_OFFSET_MS);

export interface FinanceContext {
  agencyId: string;
  employeeId: string;
  role: Role;
}

async function loadStaff(ctx: FinanceContext) {
  const staff = await prisma.employee.findFirst({ where: { id: ctx.employeeId, agencyId: ctx.agencyId }, select: { id: true, branchId: true, branch: { select: { name: true } } } });
  if (!staff) throw forbidden('This account is not an employee of the agency');
  return staff;
}

// ─────────────── Expenses (Web · Finance) ───────────────

const expenseInclude = {
  bus: { select: { plateNumber: true } },
  recordedBy: { select: { user: { select: { fullName: true, role: true } } } },
} satisfies Prisma.ExpenseInclude;

function toExpenseRow(e: Prisma.ExpenseGetPayload<{ include: typeof expenseInclude }>): ExpenseRow {
  // Salaries come from HR, bus costs from Fleet, the rest was recorded on the Finance page
  let source: ExpenseRow['source'] = 'FINANCE';
  if (e.category === 'SALARY') source = 'HR';
  else if (e.busId) source = 'FLEET';
  return {
    id: e.id,
    category: e.category,
    description: e.description,
    amount: e.amount,
    busPlate: e.bus?.plateNumber ?? null,
    source,
    recordedBy: e.recordedBy.user.fullName,
    recordedByRole: e.recordedBy.user.role,
    incurredAt: e.incurredAt.toISOString(),
  };
}

// GET /finance/expenses: the period's expenses, with the total of each category for the tabs
export async function listExpenses(query: ExpensesQuery, agencyId: string): Promise<ExpenseList> {
  const { from, to } = periodRange(query.period);
  const inPeriod: Prisma.ExpenseWhereInput = { agencyId, incurredAt: { gte: from, lt: to } };
  const where = { ...inPeriod, ...(query.category ? { category: query.category } : {}) };
  const [items, total, byCategory] = await Promise.all([
    prisma.expense.findMany({ where, include: expenseInclude, orderBy: { incurredAt: 'desc' }, skip: (query.page - 1) * query.limit, take: query.limit }),
    prisma.expense.count({ where }),
    prisma.expense.groupBy({ by: ['category'], where: inPeriod, _sum: { amount: true } }),
  ]);
  const sum = (c: string) => byCategory.find((g) => g.category === c)?._sum.amount ?? 0;
  return {
    items: items.map(toExpenseRow),
    page: query.page,
    limit: query.limit,
    total,
    totals: { ALL: byCategory.reduce((n, g) => n + (g._sum.amount ?? 0), 0), FUEL: sum('FUEL'), MAINTENANCE: sum('MAINTENANCE'), SALARY: sum('SALARY'), OTHER: sum('OTHER') },
  };
}

// POST /finance/expenses: an expense that is not fuel, a repair or a salary (those come from Fleet and HR)
export async function createExpense(input: CreateExpenseInput, ctx: FinanceContext): Promise<ExpenseRow> {
  const staff = await loadStaff(ctx);
  const created = await prisma.$transaction(async (tx) => {
    const e = await recordExpense(tx, {
      agencyId: ctx.agencyId,
      category: 'OTHER',
      amount: input.amount,
      description: input.description,
      recordedById: staff.id,
      branchId: staff.branchId ?? undefined,
    });
    return input.incurredAt ? tx.expense.update({ where: { id: e.id }, data: { incurredAt: new Date(input.incurredAt) } }) : e;
  });
  return toExpenseRow(await prisma.expense.findUniqueOrThrow({ where: { id: created.id }, include: expenseInclude }));
}

// ─────────────── Days of cash (Web · Finance, Staff app) ───────────────

const remittanceInclude = {
  employee: { select: { jobTitle: true, user: { select: { fullName: true, role: true } } } },
  branch: { select: { name: true } },
  closedBy: { select: { user: { select: { fullName: true } } } },
  entries: { select: { purpose: true, amount: true } },
} satisfies Prisma.CashRemittanceInclude;

function toRemittanceRow(r: Prisma.CashRemittanceGetPayload<{ include: typeof remittanceInclude }>): RemittanceRow {
  const part = (purpose: string) => r.entries.filter((e) => e.purpose === purpose).reduce((n, e) => n + e.amount, 0);
  return {
    id: r.id,
    employeeId: r.employeeId,
    employeeName: r.employee.user.fullName,
    role: r.employee.user.role,
    jobTitle: r.employee.jobTitle,
    branchName: r.branch.name,
    day: dayKey(r.day),
    amountDue: r.amountDue,
    amountRemitted: r.amountRemitted,
    status: r.status,
    breakdown: { tickets: part('TICKET'), parcelFees: part('PARCEL_FEE'), cashOnDelivery: part('COD_COLLECTION') },
    note: r.note,
    closedBy: r.closedBy?.user.fullName ?? null,
    closedAt: r.closedAt?.toISOString() ?? null,
  };
}

// Who sees which days: the branch manager their branch, the accountant and the owner every branch,
// anybody else (courier, counter agent, driver) only their own cash.
async function remittanceScope(ctx: FinanceContext): Promise<{ where: Prisma.CashRemittanceWhereInput; branch: string | null }> {
  const agency: Prisma.CashRemittanceWhereInput = { branch: { agencyId: ctx.agencyId } };
  if (ctx.role === 'ACCOUNTANT' || ctx.role === 'AGENCY_OWNER') return { where: agency, branch: null };
  const staff = await loadStaff(ctx);
  if (ctx.role === 'BRANCH_MANAGER' && staff.branchId) return { where: { ...agency, branchId: staff.branchId }, branch: staff.branch?.name ?? null };
  if (ctx.role === 'BRANCH_MANAGER') return { where: agency, branch: null };
  return { where: { ...agency, employeeId: staff.id }, branch: staff.branch?.name ?? null };
}

// GET /finance/remittances?day=: the day's cash per person, and older days nobody closed yet
export async function listRemittances(day: string | undefined, ctx: FinanceContext): Promise<RemittanceDay> {
  const key = day ?? dayKey(new Date());
  const date = dayFromKey(key);
  const { where, branch } = await remittanceScope(ctx);
  const rows = await prisma.cashRemittance.findMany({
    where: { ...where, OR: [{ day: date }, { status: 'OPEN', day: { lt: date } }] },
    include: remittanceInclude,
    orderBy: [{ day: 'asc' }, { amountDue: 'desc' }],
  });
  const open = rows.filter((r) => r.status === 'OPEN');
  // Still to hand in first, like the design
  const sorted = [...open, ...rows.filter((r) => r.status !== 'OPEN')];
  return {
    day: key,
    branch,
    open: { amount: open.reduce((n, r) => n + r.amountDue - r.amountRemitted, 0), people: new Set(open.map((r) => r.employeeId)).size },
    rows: sorted.map(toRemittanceRow),
  };
}

// POST /finance/remittances/:id/close: ONLY a branch manager, for the cash handed in at their branch.
// SETTLED when the count covers the amount due, SHORT otherwise (with a note). A closed day never changes.
export async function closeRemittance(id: string, input: CloseRemittanceInput, ctx: FinanceContext): Promise<RemittanceRow> {
  // The route lets the owner through every staff check: this rule is stricter on purpose
  if (ctx.role !== 'BRANCH_MANAGER') throw forbidden('Only the branch manager counts the cash and closes the day');
  const staff = await loadStaff(ctx);
  const day = await prisma.cashRemittance.findFirst({ where: { id, branch: { agencyId: ctx.agencyId } } });
  if (!day) throw notFound('Day of cash');
  if (day.branchId !== staff.branchId) throw forbidden('This cash is handed in at another branch: its manager closes it');
  if (day.status !== 'OPEN') throw conflict('This day is already closed: it stays in the history as it was closed');
  const status = input.amountCounted >= day.amountDue ? 'SETTLED' : 'SHORT';
  if (status === 'SHORT' && !input.note) throw badRequest('Say why the cash is short', { note: ['Say why the cash is short'] });
  // Conditional: two managers clicking at the same moment cannot close it twice
  const closed = await prisma.cashRemittance.updateMany({
    where: { id: day.id, status: 'OPEN' },
    data: { status, amountRemitted: input.amountCounted, note: input.note ?? null, closedById: staff.id, closedAt: new Date() },
  });
  if (closed.count === 0) throw conflict('This day is already closed: it stays in the history as it was closed');
  return toRemittanceRow(await prisma.cashRemittance.findUniqueOrThrow({ where: { id: day.id }, include: remittanceInclude }));
}

const HANDED_IN_SHOWN = 10;

// GET /finance/remittances/mine: the staff app's "Cash to remit"
export async function myCash(ctx: FinanceContext): Promise<MyCash> {
  const staff = await loadStaff(ctx);
  const [open, closed] = await Promise.all([
    prisma.cashRemittance.findMany({
      where: { employeeId: staff.id, status: 'OPEN' },
      include: {
        branch: { select: { name: true } },
        entries: {
          orderBy: { createdAt: 'desc' },
          include: { payment: { select: { parcel: { select: { trackingCode: true, receiverName: true, senderName: true } }, ticket: { select: { code: true, passengerName: true } } } } },
        },
      },
      orderBy: { day: 'desc' },
    }),
    prisma.cashRemittance.findMany({ where: { employeeId: staff.id, status: { not: 'OPEN' } }, orderBy: { day: 'desc' }, take: HANDED_IN_SHOWN }),
  ]);
  return {
    inHand: open.reduce((n, r) => n + r.amountDue - r.amountRemitted, 0),
    branch: open[0]?.branch.name ?? staff.branch?.name ?? null,
    collected: open.flatMap((r) =>
      r.entries.map((e) => {
        const parcel = e.payment.parcel;
        const ticket = e.payment.ticket;
        const who = e.purpose === 'COD_COLLECTION' ? parcel?.receiverName : (parcel?.senderName ?? ticket?.passengerName);
        return {
          label: e.amount < 0 ? `Given back · ${who ?? ''}`.trim() : (who ?? 'Cash'),
          trackingCode: parcel?.trackingCode ?? ticket?.code ?? null,
          at: e.createdAt.toISOString(),
          amount: e.amount,
        };
      }),
    ),
    handedIn: closed.map((r) => ({ day: dayKey(r.day), amountDue: r.amountDue, amountRemitted: r.amountRemitted, status: r.status as 'SETTLED' | 'SHORT' })),
  };
}
