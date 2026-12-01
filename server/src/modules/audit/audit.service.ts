import type { Prisma } from '@prisma/client';
import type { AuditRow, Paginated } from '@contracts/api-types';
import { prisma } from '../../lib/prisma';
import type { AuditQuery } from './audit.schemas';

// Owner: Lead (Fanyi Charllson). agencyId = null: the TransitPro team sees every line; an owner only their agency's.
export async function list(q: AuditQuery, agencyId: string | null): Promise<Paginated<AuditRow>> {
  const where: Prisma.AuditLogWhereInput = {
    ...(agencyId ? { agencyId } : {}),
    ...(q.action ? { action: { startsWith: q.action } } : {}),
    ...(q.q
      ? { OR: [{ actorName: { contains: q.q, mode: 'insensitive' } }, { entityId: { contains: q.q, mode: 'insensitive' } }, { ip: { contains: q.q } }, { detail: { contains: q.q, mode: 'insensitive' } }] }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.auditLog.findMany({ where, orderBy: { at: 'desc' }, skip: (q.page - 1) * q.limit, take: q.limit }),
    prisma.auditLog.count({ where }),
  ]);
  return { items: rows.map((r) => ({ ...r, at: r.at.toISOString() })), page: q.page, limit: q.limit, total };
}
