// Query hooks for Passengers, On the road, My trips, Cash, Profile and Invite. Every hook calls the real server.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '@/lib/api';
import type { InvitePreview, Me, MyCash, SessionResponse } from '@contracts/api-types';
import { authKeys } from '@/modules/auth/auth.queries';
import type { DriverTrip, StaffStats, TripManifest, TripStop } from './staff.types';
import { bookingApi, staffKeys } from './staff.queries';

const MANIFEST_REFRESH_MS = 20_000; // the counter agent can board people too

// GET /booking/trips/:id/manifest → TripManifest (Booking, not built yet)
export function useTripManifest(tripId: string) {
  return useQuery<TripManifest, ApiError>({
    queryKey: staffKeys.trip(tripId),
    enabled: !!tripId,
    queryFn: () => bookingApi<TripManifest>(`/booking/trips/${encodeURIComponent(tripId)}/manifest`),
    // While passengers are boarding, keep the list fresh.
    refetchInterval: (q) => (q.state.data?.trip.status === 'BOARDING' ? MANIFEST_REFRESH_MS : false),
  });
}

// Stops for "On the road". No endpoint has the stops in between: origin and destination only.
export function tripStops(trip: DriverTrip): TripStop[] {
  return [
    { city: trip.originCity, plannedAt: trip.departureAt },
    { city: trip.destinationCity, plannedAt: trip.arrivalEta },
  ];
}

// Courier · Cash to remit: GET /finance/remittances/mine (cash in hand, collected, days handed in)
export function useCourierCash() {
  return useQuery<MyCash, ApiError>({
    queryKey: staffKeys.courierCash,
    queryFn: () => api<MyCash>('/finance/remittances/mine'),
  });
}

// Staff · Profile stat cards. No endpoint yet: null = hide the cards.
export function useStaffStats(role: Me['role']) {
  return useQuery<StaffStats | null, ApiError>({
    queryKey: ['staff', 'stats', role],
    queryFn: () => Promise.resolve(null),
  });
}

// POST /auth/password/change { currentPassword, newPassword } → SessionResponse (works today)
export function useChangePassword() {
  return useMutation<SessionResponse, ApiError, { currentPassword: string; newPassword: string }>({
    mutationFn: (body) => api<SessionResponse>('/auth/password/change', { method: 'POST', body }),
  });
}

// ── Invite (HR, works today) ──────────────────────────────────────────────────

// GET /hr/invites/:token → InvitePreview (public)
export function useInvite(token: string) {
  return useQuery<InvitePreview, ApiError>({
    queryKey: ['hr', 'invite', token],
    enabled: !!token,
    retry: false,
    queryFn: () => api<InvitePreview>(`/hr/invites/${encodeURIComponent(token)}`),
  });
}

// POST /hr/invites/:token/accept { password } → SessionResponse, sets the session cookie.
// Then /auth/me is fetched again: its role makes the gate in app/_layout.tsx open the staff app.
export function useAcceptInvite(token: string) {
  const qc = useQueryClient();
  return useMutation<SessionResponse, ApiError, { password: string; invite: InvitePreview }>({
    mutationFn: ({ password }) =>
      api<SessionResponse>(`/hr/invites/${encodeURIComponent(token)}/accept`, { method: 'POST', body: { password } }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: authKeys.me });
    },
  });
}
