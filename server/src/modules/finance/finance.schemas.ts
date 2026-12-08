import { z } from 'zod';

const isoDate = z.string().datetime({ offset: true, message: 'Use an ISO date (2026-12-07T08:00:00.000Z)' });
const money = z.number().int('A whole amount of FCFA').positive().max(50_000_000);
const page = z.coerce.number().int().min(1).default(1);
const limit = z.coerce.number().int().min(1).max(100).default(20);

export const period = z.enum(['today', 'week', 'month']);

export const summaryQuery = z.object({ period: period.default('today') });

// A period, or an explicit range of at most a year (the pair is checked in the service: query schemas stay
// plain objects so the API documentation can list their fields)
export const revenueQuery = z.object({
  period: period.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  groupBy: z.enum(['day', 'route', 'bus']).default('day'),
});

export const paymentsQuery = z.object({
  status: z.enum(['PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED']).optional(),
  method: z.enum(['MTN_MOMO', 'ORANGE_MONEY', 'CASH']).optional(),
  purpose: z.enum(['TICKET', 'PARCEL_FEE', 'COD_COLLECTION', 'SUBSCRIPTION']).optional(),
  page,
  limit,
});

export const expensesQuery = z.object({
  period: period.default('week'),
  category: z.enum(['FUEL', 'MAINTENANCE', 'SALARY', 'OTHER']).optional(),
  page,
  limit,
});

// Web · Finance "Record expense": office, road toll... Fuel and repairs come from Fleet, salaries from HR.
export const createExpenseSchema = z.object({
  amount: money,
  description: z.string().trim().min(3).max(300),
  incurredAt: isoDate.refine((v) => new Date(v).getTime() <= Date.now() + 60_000, 'An expense cannot be in the future').optional(),
});

export const remittancesQuery = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a day like 2026-12-07').optional(),
});

// The branch manager counts the cash. Less than due = SHORT, and the note says why.
export const closeRemittanceSchema = z.object({
  amountCounted: z.number().int('A whole amount of FCFA').nonnegative().max(100_000_000),
  note: z.string().trim().min(3).max(300).optional(),
});

export const idParam = z.object({ id: z.string().trim().min(1).max(40) });

// GET /finance/reports/:kind?month=2026-11&branchId=&download=1
export const reportParams = z.object({ kind: z.enum(['monthly', 'cash', 'buses', 'parcels', 'staff']) });
export const reportQuery = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month like 2026-11'),
  branchId: z.string().trim().min(1).max(40).optional(),
  download: z.enum(['1']).optional(), // 1 = save the file; otherwise the browser shows it
});

export type RevenueQuery = z.infer<typeof revenueQuery>;
export type PaymentsQuery = z.infer<typeof paymentsQuery>;
export type ExpensesQuery = z.infer<typeof expensesQuery>;
export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;
export type CloseRemittanceInput = z.infer<typeof closeRemittanceSchema>;
