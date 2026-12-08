import { Router, type Request } from 'express';
import { z } from 'zod';
import { agencyIdOf, requireAuth, requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { audit } from '../../lib/audit';
import {
  closeRemittanceSchema,
  createExpenseSchema,
  expensesQuery,
  idParam,
  reportParams,
  reportQuery,
  paymentsQuery,
  remittancesQuery,
  revenueQuery,
  summaryQuery,
} from './finance.schemas';
import * as finance from './finance.service';
import * as reports from './finance.reports';
import { reportPdf } from './finance.monthly';

// Owner: Ngwese Fidel (Finance & Reporting), after Sweet.
// Screens: web Finance page, dashboard KPIs and revenue chart, courier "Cash to remit".
// Contract: docs/API.md, section "Finance". Same style as modules/parcels: validate -> role -> service -> { data }.
// Other modules call payments.service.ts to take money, and finance.service.ts for escrow, cash and expenses.
export const financeRouter = Router();

financeRouter.use(requireAuth);

// Who is asking: the agency and role come from the session, never from the request
const ctx = (req: Request): finance.FinanceContext => ({ agencyId: agencyIdOf(req), employeeId: req.user?.employeeId ?? '', role: req.user!.role });

financeRouter.get('/summary', requireRole('ACCOUNTANT', 'BRANCH_MANAGER'), validate({ query: summaryQuery }), async (req, res) => {
  const { period } = req.query as unknown as z.infer<typeof summaryQuery>;
  res.json({ data: await reports.summary(period, ctx(req)) });
});
financeRouter.get('/revenue', requireRole('ACCOUNTANT', 'BRANCH_MANAGER'), validate({ query: revenueQuery }), async (req, res) => {
  res.json({ data: await reports.revenue(req.query as unknown as z.infer<typeof revenueQuery>, agencyIdOf(req)) });
});
financeRouter.get('/payments', requireRole('ACCOUNTANT', 'BRANCH_MANAGER'), validate({ query: paymentsQuery }), async (req, res) => {
  res.json({ data: await reports.payments(req.query as unknown as z.infer<typeof paymentsQuery>, agencyIdOf(req)) });
});
financeRouter.get('/expenses', requireRole('ACCOUNTANT', 'BRANCH_MANAGER'), validate({ query: expensesQuery }), async (req, res) => {
  res.json({ data: await finance.listExpenses(req.query as unknown as z.infer<typeof expensesQuery>, agencyIdOf(req)) });
});
// Office, road toll... (fuel and repairs come from Fleet, salaries from HR)
financeRouter.post('/expenses', requireRole('ACCOUNTANT', 'BRANCH_MANAGER'), validate({ body: createExpenseSchema }), audit('finance.expense_add', (req) => String(req.body.amount)), async (req, res) => {
  res.status(201).json({ data: await finance.createExpense(req.body, ctx(req)) });
});

// Cash each person must hand in. Courier, counter agent, driver: their own days only (checked in the service).
financeRouter.get('/remittances', requireRole('ACCOUNTANT', 'BRANCH_MANAGER', 'COURIER', 'COUNTER_AGENT', 'DRIVER'), validate({ query: remittancesQuery }), async (req, res) => {
  const { day } = req.query as unknown as z.infer<typeof remittancesQuery>;
  res.json({ data: await finance.listRemittances(day, ctx(req)) });
});
financeRouter.get('/remittances/mine', requireRole('COURIER', 'COUNTER_AGENT', 'DRIVER', 'BRANCH_MANAGER'), async (req, res) => {
  res.json({ data: await finance.myCash(ctx(req)) });
});
// Branch manager only (the owner too is refused, in the service): SETTLED or SHORT, then never changed
financeRouter.post(
  '/remittances/:id/close',
  requireRole('BRANCH_MANAGER'),
  validate({ params: idParam, body: closeRemittanceSchema }),
  audit('finance.remittance_close', (req) => String(req.body.amountCounted)),
  async (req, res) => {
    res.json({ data: await finance.closeRemittance(String(req.params.id), req.body, ctx(req)) });
  },
);

// Web · Reports: a real PDF made on the server (monthly, cash, buses, parcels, staff) for one month
financeRouter.get('/reports/:kind', requireRole('ACCOUNTANT', 'BRANCH_MANAGER', 'FLEET_MANAGER'), validate({ params: reportParams, query: reportQuery }), audit('finance.report', (req) => `${req.params.kind} ${String(req.query.month)}`), async (req, res) => {
  const q = req.query as unknown as z.infer<typeof reportQuery>;
  const { kind } = req.params as z.infer<typeof reportParams>;
  const { pdf, fileName } = await reportPdf(kind, q.month, agencyIdOf(req), q.branchId);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${q.download ? 'attachment' : 'inline'}; filename="${fileName}"`);
  res.send(pdf);
});
