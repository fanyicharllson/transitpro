import { z } from 'zod';
import { phoneSchema } from '../auth/auth.schemas';

// Booking & Ticketing: every request body, query and URL parameter.

const isoDate = z.string().datetime({ offset: true, message: 'Use an ISO date (2026-12-14T07:00:00.000Z)' });
const id = z.string().trim().min(1).max(40);
const city = z.string().trim().min(2).max(60);
const money = z.number().int('A whole amount of FCFA').positive().max(1_000_000);

// Web · Trips & booking: a route of the agency ("Douala → Yaoundé, 4 h, 6,000 FCFA")
export const createRouteSchema = z
  .object({
    originCity: city,
    destinationCity: city,
    durationMinutes: z.number().int().min(15).max(48 * 60),
    basePrice: money,
  })
  .refine((r) => r.originCity.toLowerCase() !== r.destinationCity.toLowerCase(), { message: 'The destination must be another city', path: ['destinationCity'] });

// Web · Schedule: one departure. The branches default to the route's cities; a branch manager's own
// branch is always the origin. arrivalEta = departureAt + the route's duration.
export const createTripSchema = z.object({
  routeId: id,
  busId: id,
  driverId: id.optional(),
  departureAt: isoDate,
  price: money.optional(), // default: the route's base price
  originBranchId: id.optional(),
  destinationBranchId: id.optional(),
});

export const tripListQuery = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a day like 2026-12-14').optional(), // Cameroon day; default: today
  status: z.enum(['SCHEDULED', 'BOARDING', 'DEPARTED', 'ARRIVED', 'CANCELLED']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// Driver Today "Start trip" (DEPARTED), "Arrived" (ARRIVED); the branch manager opens boarding (BOARDING)
export const tripStatusSchema = z.object({ status: z.enum(['BOARDING', 'DEPARTED', 'ARRIVED']) });

export const scheduleQuery = z.object({
  week: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the Monday of the week, like 2026-12-07').optional(),
});

// Customer · Search: public, no login
export const searchQuery = z.object({
  from: city,
  to: city,
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a day like 2026-12-14'), // Cameroon day
  sort: z.enum(['earliest', 'cheapest', 'rating']).default('earliest'),
});

// Customer · Pay (Mobile Money), or the counter (cash or Mobile Money)
export const bookTicketSchema = z.object({
  tripId: id,
  seatNumber: z.number().int().min(1).max(100),
  passengerName: z.string().trim().min(2).max(100),
  passengerIdNumber: z.string().trim().min(4).max(30).optional(), // CNI, checked by the driver at boarding
  paymentMethod: z.enum(['MTN_MOMO', 'ORANGE_MONEY', 'CASH']),
  payerPhone: phoneSchema.optional(), // Mobile Money number that pays (required unless cash)
});

export const idParam = z.object({ id });
export const codeParam = z.object({ code: z.string().trim().min(1).max(20) });
export const boardTicketSchema = z.object({ tripId: id });
export const reviewTripSchema = z.object({
  tripId: id,
  overall: z.number().int().min(1).max(5),
  onTime: z.number().int().min(1).max(5).optional(),
  comfort: z.number().int().min(1).max(5).optional(),
  parcels: z.number().int().min(1).max(5).optional(),
  staff: z.number().int().min(1).max(5).optional(),
  comment: z.string().trim().max(1000).optional(),
});

export type CreateRouteInput = z.infer<typeof createRouteSchema>;
export type CreateTripInput = z.infer<typeof createTripSchema>;
export type TripListQuery = z.infer<typeof tripListQuery>;
export type SearchQuery = z.infer<typeof searchQuery>;
export type BookTicketInput = z.infer<typeof bookTicketSchema>;
