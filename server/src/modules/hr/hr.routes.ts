import { Router, type Request } from 'express';
import type { z } from 'zod';
import { agencyIdOf, requireAuth, requireRole, setSessionCookie } from '../../middleware/auth';
import { authLimiter } from '../../middleware/security';
import { validate } from '../../middleware/validate';
import { notImplemented } from '../../lib/http-error';
import { audit, record } from '../../lib/audit';
import { prisma } from '../../lib/prisma';
import { publicUser } from '../auth/auth.service';
import { BULK_MAX, acceptInviteSchema, bulkInviteSchema, createInviteSchema, employeesQuery, idParams, payrollRunSchema, tokenParams, updateEmployeeSchema } from './hr.schemas';
import * as hr from './hr.service';

// Owner: Joy (Human Resources). Invites and the staff list built by the Lead (Dec 2026).
// Screens: web Staff page, web and staff app "Invite · set password".
// Rules that link modules: a driver with an expired licence cannot be assigned to a trip;
// only an invite creates a staff account (customers can never become staff by themselves).
export const hrRouter = Router();

// Public: the link in the email
hrRouter.get('/invites/:token', validate({ params: tokenParams }), async (req, res) => {
  res.json({ data: await hr.preview(String(req.params.token)) });
});
hrRouter.post('/invites/:token/accept', authLimiter, validate({ params: tokenParams, body: acceptInviteSchema }), async (req, res) => {
  const user = await hr.accept(String(req.params.token), req.body.password, req.body.fullName);
  setSessionCookie(res, user);
  record(req, { action: 'hr.invite_accepted', actorId: user.id, actorName: user.fullName, actorRole: user.role, agencyId: user.agencyId, entityId: user.id });
  res.status(201).json({ data: { user: publicUser(user) } });
});

hrRouter.use(requireAuth);

// The owner prepares the team while the agency waits for verification (invites go out on approval)
const agency = (req: Request) => agencyIdOf(req, { allowPending: true });

hrRouter.get('/invites', requireRole('HR_OFFICER', 'AGENCY_OWNER'), async (req, res) => {
  res.json({ data: await hr.listInvites(agency(req)) });
});
hrRouter.post('/invites', requireRole('HR_OFFICER', 'AGENCY_OWNER'), validate({ body: createInviteSchema }), audit('hr.invite', (req) => `${req.body.email} · ${req.body.role}`), async (req, res) => {
  res.status(201).json({ data: await hr.createInvite(agency(req), req.body, req.user!.id) });
});
// Bulk: a list read from a CSV, Excel or PDF file in the browser (max BULK_MAX rows)
hrRouter.post('/invites/bulk', requireRole('HR_OFFICER'), validate({ body: bulkInviteSchema }), audit('hr.invite_bulk', (req) => `${req.body.invites.length} rows (max ${BULK_MAX})`), async (req, res) => {
  res.status(201).json({ data: await hr.createMany(agency(req), req.body.invites, req.user!.id) });
});
hrRouter.post('/invites/:id/resend', requireRole('HR_OFFICER'), validate({ params: idParams }), audit('hr.invite_resend'), async (req, res) => {
  res.json({ data: await hr.resend(agencyIdOf(req), String(req.params.id)) });
});
hrRouter.post('/invites/:id/cancel', requireRole('HR_OFFICER'), validate({ params: idParams }), audit('hr.invite_cancel'), async (req, res) => {
  await hr.cancel(agency(req), String(req.params.id));
  res.json({ data: { ok: true } });
});

hrRouter.get('/employees', requireRole('HR_OFFICER', 'BRANCH_MANAGER', 'AGENCY_OWNER'), validate({ query: employeesQuery }), async (req, res) => {
  const me = await prisma.employee.findUnique({ where: { id: req.user!.employeeId ?? '' }, select: { branchId: true } });
  res.json({ data: await hr.employees(agency(req), req.query as unknown as z.infer<typeof employeesQuery>, { role: req.user!.role, branchId: me?.branchId ?? null }) });
});

hrRouter.patch('/employees/:id', requireRole('HR_OFFICER'), validate({ params: idParams, body: updateEmployeeSchema }), audit('hr.employee_update'), async (req, res) => {
  res.json({ data: await hr.updateEmployee(agency(req), String(req.params.id), req.body, req.user!.employeeId ?? '') });
});
hrRouter.get('/alerts/licences', requireRole('HR_OFFICER', 'BRANCH_MANAGER'), async () => {
  throw notImplemented('Drivers whose licence expires in the next 30 days');
});
hrRouter.post('/payroll/run', requireRole('HR_OFFICER'), validate({ body: payrollRunSchema.optional() }), audit('hr.payroll_run'), async (req, res) => {
  res.status(201).json({ data: await hr.runPayroll(agency(req), req.body?.month, req.user!.employeeId ?? '') });
});
