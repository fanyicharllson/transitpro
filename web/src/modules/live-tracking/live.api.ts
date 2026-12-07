import { useQuery } from '@tanstack/react-query';
import type { CourierRoute, LiveMap } from '@contracts/api-types';
import { api } from '../../lib/api';
import { keys } from '../../lib/queryClient';

// Live tracking (server: Fleet, GET /fleet/live). Drivers' phones send the bus position every 30 s,
// so asking every 15 s is enough to follow them.
const REFRESH_MS = 15_000;

export function useLiveMap() {
  return useQuery({
    queryKey: keys.live,
    queryFn: () => api.get<LiveMap>('/fleet/live'),
    refetchInterval: REFRESH_MS,
  });
}

// The selected courier's stops today
export function useCourierRoute(id: string | undefined) {
  return useQuery({
    queryKey: keys.courierRoute(id ?? ''),
    queryFn: () => api.get<CourierRoute>(`/fleet/live/couriers/${id}`),
    enabled: !!id,
    refetchInterval: REFRESH_MS,
  });
}
