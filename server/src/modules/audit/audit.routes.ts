import { Router } from 'express';
import type { z } from 'zod';
import { agencyIdOf, requireAuth, requirePlatformAdmin, requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { auditQuery } from './audit.schemas';
import * as auditLog from './audit.service';

// Owner: Lead (Fanyi Charllson). The audit log is read-only: nothing here writes it (see lib/audit.ts).
export const auditRouter = Router();
auditRouter.use(requireAuth);

auditRouter.get('/mine', requireRole('AGENCY_OWNER'), validate({ query: auditQuery }), async (req, res) => {
  res.json({ data: await auditLog.list(req.query as unknown as z.infer<typeof auditQuery>, agencyIdOf(req, { allowPending: true })) });
});

auditRouter.get('/admin', requirePlatformAdmin, validate({ query: auditQuery }), async (req, res) => {
  res.json({ data: await auditLog.list(req.query as unknown as z.infer<typeof auditQuery>, null) });
});
