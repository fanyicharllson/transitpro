import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { AuditRow, Paginated } from '@contracts/api-types';
import { api } from '../../lib/api';
import { keys } from '../../lib/queryClient';

export interface AuditFilters {
  action?: string;
  q?: string;
  page: number;
}

// admin: the whole platform (TransitPro team). Otherwise the owner's own agency.
export function useAudit(admin: boolean, filters: AuditFilters) {
  const scope = admin ? 'admin' : 'mine';
  return useQuery({
    queryKey: keys.audit(scope, filters),
    queryFn: () => api.get<Paginated<AuditRow>>(`/audit/${scope}`, { ...filters }),
    placeholderData: keepPreviousData,
  });
}
