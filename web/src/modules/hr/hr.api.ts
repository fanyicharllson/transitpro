import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BulkInviteResult, EmployeeRow, InvitePreview, Paginated, PendingInviteRow, PublicUser, Role } from '@contracts/api-types';
import { api } from '../../lib/api';
import { keys } from '../../lib/queryClient';

export interface EmployeeFilters {
  role?: Role;
  q?: string;
  page: number;
}

export function useEmployees(filters: EmployeeFilters) {
  return useQuery({ queryKey: keys.employees(filters), queryFn: () => api.get<Paginated<EmployeeRow>>('/hr/employees', { ...filters }), placeholderData: keepPreviousData });
}

export function useInvites(enabled = true) {
  return useQuery({ queryKey: keys.invites, queryFn: () => api.get<PendingInviteRow[]>('/hr/invites'), enabled });
}

export interface InviteBody {
  fullName: string;
  email: string;
  phone?: string;
  role: Role;
  branchId?: string;
}

function useStaffMutation<V, R>(fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ['staff'] }) });
}
export const useCreateInvite = () => useStaffMutation((v: InviteBody) => api.post<PendingInviteRow>('/hr/invites', v));
export const useBulkInvite = () => useStaffMutation((invites: InviteBody[]) => api.post<BulkInviteResult>('/hr/invites/bulk', { invites }));
export const useResendInvite = () => useStaffMutation((id: string) => api.post<PendingInviteRow>(`/hr/invites/${id}/resend`));
export const useCancelInvite = () => useStaffMutation((id: string) => api.post(`/hr/invites/${id}/cancel`));

// The invited person (public page, from the email link)
export function useInvitePreview(token: string) {
  return useQuery({ queryKey: keys.invite(token), queryFn: () => api.get<InvitePreview>(`/hr/invites/${token}`), retry: false });
}
export function useAcceptInvite(token: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { password: string; fullName?: string }) => api.post<{ user: PublicUser }>(`/hr/invites/${token}/accept`, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.me }),
  });
}
