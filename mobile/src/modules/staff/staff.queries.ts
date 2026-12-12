// TanStack Query hooks for the staff app. Every hook calls the real server through api().
// Booking endpoints (driver trips, boarding) are not built yet: until they are, the screens show
// "not on the server yet" instead of fake data.
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Location from 'expo-location';
import { api, ApiError } from '@/lib/api';
import type { MaintenanceRecord, MyCash, ParcelDetail, ParcelListItem } from '@contracts/api-types';
import type {
  BoardingCheck,
  BoardingResult,
  CourierDay,
  DriverTrip,
  ParcelScanView,
  StopDetail,
} from './staff.types';
import { isSameDay } from './staff.format';

export const staffKeys = {
  driverTrips: ['staff', 'trips', 'driver'] as const,
  // Shared with the scanner and the passenger list: invalidate after each boarding.
  trip: (tripId: string) => ['staff', 'trip', tripId] as const,
  myParcels: ['staff', 'parcels', 'mine'] as const,
  stop: (code: string) => ['staff', 'parcels', 'stop', code] as const,
  courierDay: ['staff', 'courier', 'day'] as const,
  courierCash: ['staff', 'courier', 'cash'] as const,
};

// A Booking endpoint that does not exist yet answers 501 (stub) or 404 "No route": show one clear sentence
// instead of a technical message. Every other error passes through unchanged.
export async function bookingApi<T>(path: string, options?: Parameters<typeof api>[1]): Promise<T> {
  try {
    return await api<T>(path, options);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 501 || (e.status === 404 && e.message.startsWith('No route'))))
      throw new ApiError(501, 'NOT_READY', 'Your trips are not on the server yet. Ask your branch manager for today\'s trip.');
    throw e;
  }
}

// ── Driver ────────────────────────────────────────────────────────────────────

// GET /booking/trips/driver → DriverTrip[] (Booking, not built yet)
export function useDriverTrips() {
  return useQuery<DriverTrip[], ApiError>({
    queryKey: staffKeys.driverTrips,
    queryFn: () => bookingApi<DriverTrip[]>('/booking/trips/driver'),
    retry: (count, e) => e.status !== 501 && count < 2,
  });
}

// PATCH /booking/trips/:id/status { status } (Booking, not built yet)
export function useSetTripStatus() {
  const qc = useQueryClient();
  return useMutation<DriverTrip, ApiError, { tripId: string; status: DriverTrip['status'] }>({
    mutationFn: ({ tripId, status }) =>
      bookingApi<DriverTrip>(`/booking/trips/${encodeURIComponent(tripId)}/status`, { method: 'PATCH', body: { status } }),
    onSuccess: (trip) => {
      qc.invalidateQueries({ queryKey: staffKeys.driverTrips });
      qc.invalidateQueries({ queryKey: staffKeys.trip(trip.id) });
    },
  });
}

// POST /fleet/trips/:tripId/location { lat, lng } (Fleet, works today)
export async function sendTripLocation(tripId: string, lat: number, lng: number): Promise<void> {
  await api<unknown>(`/fleet/trips/${encodeURIComponent(tripId)}/location`, {
    method: 'POST',
    body: { lat, lng },
  });
}

// Where the bus is now, if the phone can tell quickly. A breakdown is still reported without it.
async function currentPosition(): Promise<{ lat: number; lng: number } | null> {
  try {
    const { status } = await Location.getForegroundPermissionsAsync();
    if (status !== 'granted') return null;
    const pos = (await Location.getLastKnownPositionAsync()) ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
    return { lat: pos.coords.latitude, lng: pos.coords.longitude };
  } catch {
    return null;
  }
}

// POST /fleet/breakdowns { tripId, description, lat?, lng? } → MaintenanceRecord (Fleet, works today).
// The bus goes into maintenance at once: the fleet manager sees it, its next trips stop selling.
export function useReportBreakdown() {
  const qc = useQueryClient();
  return useMutation<MaintenanceRecord, ApiError, { tripId: string; description: string }>({
    mutationFn: async ({ tripId, description }) =>
      api<MaintenanceRecord>('/fleet/breakdowns', { method: 'POST', body: { tripId, description, ...(await currentPosition()) } }),
    onSuccess: (_r, { tripId }) => {
      qc.invalidateQueries({ queryKey: staffKeys.driverTrips });
      qc.invalidateQueries({ queryKey: staffKeys.trip(tripId) });
    },
  });
}

// ── Courier ───────────────────────────────────────────────────────────────────

// GET /parcels/mine → ParcelListItem[] (works today)
export function useMyParcels() {
  return useQuery<ParcelListItem[], ApiError>({
    queryKey: staffKeys.myParcels,
    queryFn: () => api<ParcelListItem[]>('/parcels/mine'),
  });
}

// GET /parcels/:code → ParcelDetail (works today). Courier · Today shows each stop's area,
// the next stop's full address and seal, which ParcelListItem does not have.
async function fetchStopDetail(code: string): Promise<StopDetail> {
  const d = await api<ParcelDetail>(`/parcels/${encodeURIComponent(code)}`);
  return { deliveryAddress: d.deliveryAddress, sealNumber: d.security.sealNumber };
}

export function useStopDetails(codes: string[]) {
  return useQueries({
    queries: codes.map((code) => ({
      queryKey: staffKeys.stop(code),
      queryFn: () => fetchStopDetail(code),
    })),
  });
}

// Courier · Today stat tiles. Cash to remit comes from Finance (GET /finance/remittances/mine);
// Delivered and Refused have no endpoint for the courier yet: they show "–".
export function useCourierDay() {
  return useQuery<CourierDay, ApiError>({
    queryKey: staffKeys.courierDay,
    queryFn: async () => ({ delivered: null, refused: null, cashToRemit: (await api<MyCash>('/finance/remittances/mine')).inHand }),
  });
}

// Today's trip = the first trip leaving today that is not finished.
export function pickTodayTrip(trips: DriverTrip[]): DriverTrip | undefined {
  return trips
    .filter((t) => isSameDay(t.departureAt) && t.status !== 'ARRIVED' && t.status !== 'CANCELLED')
    .sort((a, b) => a.departureAt.localeCompare(b.departureAt))[0];
}

// ── Boarding (Booking, not built yet) ─────────────────────────────────────────

// GET /booking/tickets/:code/check?tripId= → BoardingCheck
export function useCheckTicket() {
  return useMutation<BoardingCheck, ApiError, { code: string; tripId: string }>({
    mutationFn: ({ code, tripId }) =>
      bookingApi<BoardingCheck>(`/booking/tickets/${encodeURIComponent(code)}/check?tripId=${encodeURIComponent(tripId)}`),
  });
}

// POST /booking/tickets/:code/board { tripId } → BoardingResult
export function useBoardTicket() {
  const qc = useQueryClient();
  return useMutation<BoardingResult, ApiError, { code: string; tripId: string }>({
    mutationFn: ({ code, tripId }) =>
      bookingApi<BoardingResult>(`/booking/tickets/${encodeURIComponent(code)}/board`, { method: 'POST', body: { tripId } }),
    // Today, the scan sheet and the passenger list read the same counters.
    onSuccess: (_r, { tripId }) => {
      qc.invalidateQueries({ queryKey: staffKeys.driverTrips });
      qc.invalidateQueries({ queryKey: staffKeys.trip(tripId) });
    },
  });
}

// ── Parcel scan (works today on the server) ───────────────────────────────────

function toScanView(d: ParcelDetail): ParcelScanView {
  return {
    trackingCode: d.trackingCode,
    status: d.status,
    fromCity: d.from.city,
    fromBranch: d.from.branch,
    toCity: d.to.city,
    homeDelivery: d.homeDelivery,
    weightKg: d.weightKg,
    sealNumber: d.security.sealNumber,
    feePaid: d.payments.some((p) => p.purpose === 'PARCEL_FEE' && p.status === 'SUCCEEDED'),
  };
}

// GET /parcels/:code. A driver may only read parcels they already carry (403 otherwise),
// so null = "not readable yet": the sheet shows the code and the server checks it on "Load".
export function useLookupParcel() {
  return useMutation<ParcelScanView | null, ApiError, { code: string }>({
    mutationFn: async ({ code }) => {
      try {
        return toScanView(await api<ParcelDetail>(`/parcels/${encodeURIComponent(code)}`));
      } catch (e) {
        if (e instanceof ApiError && e.status === 403) return null;
        throw e;
      }
    },
  });
}

// POST /parcels/:code/scan { type: "LOADED", tripId } → ParcelDetail
export function useLoadParcel() {
  const qc = useQueryClient();
  return useMutation<ParcelScanView, ApiError, { code: string; tripId: string }>({
    mutationFn: async ({ code, tripId }) =>
      toScanView(
        await api<ParcelDetail>(`/parcels/${encodeURIComponent(code)}/scan`, {
          method: 'POST',
          body: { type: 'LOADED', tripId },
        }),
      ),
    onSuccess: (_r, { tripId }) => {
      qc.invalidateQueries({ queryKey: staffKeys.driverTrips });
      qc.invalidateQueries({ queryKey: staffKeys.trip(tripId) });
    },
  });
}
