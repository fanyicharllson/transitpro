import type { NextFunction, Request, Response } from 'express';
import type { Role } from '@prisma/client';
import { prisma } from './prisma';

// Audit log of sensitive actions. Use on a route, after requireAuth:
//   router.post('/:id/approve', requirePlatformAdmin, audit('agency.approve'), handler)
// One line is written when the action SUCCEEDED (status < 400). Never put passwords, codes or money PINs in `detail`.

export interface AuditEntry {
  action: string;
  actorId?: string | null;
  actorName?: string | null;
  actorRole?: Role | null;
  agencyId?: string | null;
  entityId?: string | null;
  detail?: string | null;
}

// The action itself is already done: a problem here is logged, it never breaks the answer
export function record(req: Request, entry: AuditEntry): void {
  prisma.auditLog
    .create({ data: { ...entry, ip: req.ip ?? null, detail: entry.detail?.slice(0, 300) } })
    .catch((err: Error) => console.error(`[audit] ${entry.action} not recorded: ${err.message}`));
}

export function audit(action: string, detail?: (req: Request) => string | undefined) {
  return (req: Request, res: Response, next: NextFunction) => {
    const entityId = typeof req.params.id === 'string' ? req.params.id : null;
    const text = detail?.(req);
    res.on('finish', () => {
      if (res.statusCode >= 400) return;
      const u = req.user;
      record(req, { action, actorId: u?.id, actorName: u?.fullName, actorRole: u?.role, agencyId: u?.agencyId ?? (action.startsWith('agency.') ? entityId : null), entityId, detail: text });
    });
    next();
  };
}
