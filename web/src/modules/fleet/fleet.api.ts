import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BusClass, BusDetail, BusRow, FleetStats, FuelLogRow, MaintenanceRecord, Paginated } from '@contracts/api-types';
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

export interface NewMaintenance {
  busId: string;
  type: 'SCHEDULED_SERVICE' | 'REPAIR' | 'INSPECTION';
  description: string;
  cost: number;
}

export interface NewFuelFill {
  busId: string;
  liters: number;
  cost: number;
  odometerKm: number;
}

export function useBuses(filters: BusFilters) {
  return useQuery({
    queryKey: keys.buses(filters),
    queryFn: () => api.get<Paginated<BusRow>>('/fleet/buses', { ...filters, limit: filters.limit ?? 20 }),
    placeholderData: keepPreviousData,
  });
}

// Counters on top of the page and the numbers in the tabs
export function useFleetStats() {
  return useQuery({ queryKey: keys.fleetStats, queryFn: () => api.get<FleetStats>('/fleet/stats') });
}

// Side panel of the selected bus
export function useBusDetail(id: string | undefined) {
  return useQuery({
    queryKey: keys.bus(id ?? ''),
    queryFn: () => api.get<BusDetail>(`/fleet/buses/${id}`),
    enabled: !!id,
  });
}

// Every change can move the counters, the list and the panel: refresh all of the Fleet page
function useFleetChange<V, R>(send: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: send, onSuccess: () => qc.invalidateQueries({ queryKey: keys.fleet }) });
}

export const useAddBus = () => useFleetChange((bus: NewBus) => api.post<BusRow>('/fleet/buses', bus));

export const useUpdateBus = () =>
  useFleetChange(({ id, changes }: { id: string; changes: BusChanges }) => api.patch<BusRow>(`/fleet/buses/${id}`, changes));

export const useOpenMaintenance = () => useFleetChange((m: NewMaintenance) => api.post<MaintenanceRecord>('/fleet/maintenance', m));

export const useCompleteMaintenance = () =>
  useFleetChange(({ id, odometerKm, nextServiceDue }: { id: string; odometerKm?: number; nextServiceDue?: string | null }) =>
    api.post<MaintenanceRecord>(`/fleet/maintenance/${id}/complete`, { odometerKm, nextServiceDue }),
  );

export const useRecordFuel = () => useFleetChange((fill: NewFuelFill) => api.post<FuelLogRow>('/fleet/fuel', fill));
