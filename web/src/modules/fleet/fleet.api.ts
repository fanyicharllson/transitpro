import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BusClass, BusRow, Paginated } from '@contracts/api-types';
import { api } from '../../lib/api';
import { keys } from '../../lib/queryClient';

// Fleet & Maintenance (server: Ngwese Fidel). Contract: docs/API.md, section "Fleet".

export type BusStatus = BusRow['status'];

export interface BusFilters {
  status?: BusStatus;
  q?: string; // part of the plate number
  page: number;
  limit?: number;
}

export interface NewBus {
  plateNumber: string;
  model: string;
  capacity: number;
  busClass: BusClass;
  odometerKm: number;
  nextServiceDue: string | null;
}

// IN_MAINTENANCE is not here: only a maintenance record puts a bus in maintenance (the server refuses it)
export type BusChanges = Partial<Omit<NewBus, 'plateNumber'> & { status: 'ACTIVE' | 'OUT_OF_SERVICE' }>;

export function useBuses(filters: BusFilters) {
  return useQuery({
    queryKey: keys.buses(filters),
    queryFn: () => api.get<Paginated<BusRow>>('/fleet/buses', { ...filters, limit: filters.limit ?? 20 }),
    placeholderData: keepPreviousData,
  });
}

// Only the total, for the counters on top of the page
export function useBusCount(status?: BusStatus) {
  return useQuery({
    queryKey: keys.buses({ count: status ?? 'ALL' }),
    queryFn: async () => (await api.get<Paginated<BusRow>>('/fleet/buses', { status, limit: 1, page: 1 })).total,
  });
}

export function useAddBus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (bus: NewBus) => api.post<BusRow>('/fleet/buses', bus),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.buses() }),
  });
}

export function useUpdateBus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: BusChanges }) => api.patch<BusRow>(`/fleet/buses/${id}`, changes),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.buses() }),
  });
}
