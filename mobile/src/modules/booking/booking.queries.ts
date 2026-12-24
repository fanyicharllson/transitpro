import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '@/lib/api';
import type {
  CancelTicketResult,
  CreateReviewInput,
  CreateTicketInput,
  Review,
  SeatMap,
  Ticket,
  TripSearchResult,
} from '@contracts/api-types';
import { seatMap as mockSeatMap, tickets as mockTickets, tripSearchResults as mockTrips } from '@contracts/mocks';

// ── Keys ──────────────────────────────────────────────────────────────────────
export const bookingKeys = {
  myTickets: ['booking', 'tickets', 'mine'] as const,
  tripSearch: (params: TripSearchParams) => ['booking', 'trips', 'search', params] as const,
  seatMap: (tripId: string) => ['booking', 'trips', tripId, 'seats'] as const,
};

export interface TripSearchParams {
  from: string;
  to: string;
  date: string;
  sort?: 'earliest' | 'cheapest' | 'rating';
}

// ── GET /booking/tickets/mine ─────────────────────────────────────────────────
export function useMyTickets() {
  return useQuery<Ticket[]>({
    queryKey: bookingKeys.myTickets,
    queryFn: async () => {
      try {
        return await api<Ticket[]>('/booking/tickets/mine');
      } catch (e) {
        // Endpoint not built yet — fall back to mock so UI renders
        if (e instanceof ApiError && e.status === 501) return mockTickets;
        throw e;
      }
    },
    staleTime: 30_000,
  });
}

// ── GET /booking/trips/search ─────────────────────────────────────────────────
export function useTripSearch(params: TripSearchParams, enabled = true) {
  return useQuery<TripSearchResult[]>({
    queryKey: bookingKeys.tripSearch(params),
    queryFn: async () => {
      try {
        return await api<TripSearchResult[]>(
          `/booking/trips/search?from=${encodeURIComponent(params.from)}&to=${encodeURIComponent(params.to)}&date=${params.date}&sort=${params.sort ?? 'earliest'}`,
        );
      } catch (e) {
        if (e instanceof ApiError && e.status === 501) return mockTrips;
        throw e;
      }
    },
    enabled,
    staleTime: 30_000,
  });
}

// ── GET /booking/trips/:id/seats ──────────────────────────────────────────────
export function useSeatMap(tripId: string) {
  return useQuery<SeatMap>({
    queryKey: bookingKeys.seatMap(tripId),
    queryFn: async () => {
      try {
        return await api<SeatMap>(`/booking/trips/${tripId}/seats`);
      } catch (e) {
        if (e instanceof ApiError && e.status === 501) return mockSeatMap;
        throw e;
      }
    },
    enabled: !!tripId,
    staleTime: 30_000,
  });
}

// ── POST /booking/tickets ─────────────────────────────────────────────────────
export function useCreateTicket() {
  return useMutation<Ticket, ApiError, CreateTicketInput>({
    mutationFn: (body) => api<Ticket>('/booking/tickets', { method: 'POST', body }),
  });
}

// ── POST /booking/tickets/:id/cancel ──────────────────────────────────────────
export function useCancelTicket() {
  const qc = useQueryClient();
  return useMutation<CancelTicketResult, ApiError, { ticketId: string }>({
    mutationFn: async ({ ticketId }) => {
      try {
        return await api<CancelTicketResult>(`/booking/tickets/${ticketId}/cancel`, { method: 'POST' });
      } catch (e) {
        // Endpoint not built yet (🧱 in docs/API.md) — cancel the ticket locally so the UI works
        if (e instanceof ApiError && e.status === 501) {
          const current = qc.getQueryData<Ticket[]>(bookingKeys.myTickets);
          const ticket = current?.find((t) => t.id === ticketId);
          if (!ticket) throw e;
          const cancelled: Ticket = { ...ticket, status: 'CANCELLED' };
          return { ticket: cancelled, refund: ticket.payment.method === 'CASH' ? null : { amount: ticket.price + ticket.bookingFee, method: ticket.payment.method } };
        }
        throw e;
      }
    },
    onSuccess: ({ ticket }) => {
      qc.setQueryData<Ticket[]>(bookingKeys.myTickets, (old) => old?.map((t) => (t.id === ticket.id ? ticket : t)));
    },
  });
}

// ── POST /booking/reviews ─────────────────────────────────────────────────────
export function useRateTrip() {
  const qc = useQueryClient();
  return useMutation<Review, ApiError, CreateReviewInput>({
    mutationFn: async (body) => {
      try {
        return await api<Review>('/booking/reviews', { method: 'POST', body });
      } catch (e) {
        // Endpoint not built yet (🧱 in docs/API.md) — accept it locally so the UI works
        if (e instanceof ApiError && e.status === 501) {
          return { id: `rev_${body.ticketId}`, createdAt: new Date().toISOString(), ...body };
        }
        throw e;
      }
    },
    onSuccess: (review) => {
      qc.setQueryData<Ticket[]>(bookingKeys.myTickets, (old) => old?.map((t) => (t.id === review.ticketId ? { ...t, reviewed: true } : t)));
    },
  });
}
