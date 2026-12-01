import { z } from 'zod';

export const auditQuery = z.object({
  action: z.string().trim().max(40).optional(), // "agency", "auth", "payout", "parcel": the start of the action
  q: z.string().trim().max(60).optional(), // person, address or record
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export type AuditQuery = z.infer<typeof auditQuery>;
