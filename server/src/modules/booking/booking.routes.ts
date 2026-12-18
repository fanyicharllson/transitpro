import { Router, type Request } from 'express';
import { z } from 'zod';
import { agencyIdOf, employeeIdOf, requireAuth, requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { audit } from '../../lib/audit';
import { boardTicketSchema, bookTicketSchema, codeParam, createRouteSchema, createTripSchema, idParam, reviewTripSchema, scheduleQuery, searchQuery, tripListQuery, tripStatusSchema } from './booking.schemas';
import * as booking from './booking.service';
import * as tickets from './booking.tickets';

// Server owner: Ngwese Fidel (Booking & Ticketing), after Joy. UML owner: Adrien Tello.
// Screens: customer app Search, Search results, Choose a seat, Pay, E-ticket;
//          staff app "Scan tickets"; web "Trips & booking".
// Contract: docs/API.md, section "Booking". Follow modules/parcels for the style:
//   booking.schemas.ts (Zod) -> booking.service.ts (Prisma + rules) -> this file (HTTP only).
// Payments: payments.create(tx, ...) inside the ticket's transaction (cash passes takenBy), like Parcels.
export const bookingRouter = Router();

// Who is asking: the agency, employee and role come from the session, never from the request
const staff = (req: Request): booking.BookingContext => ({ agencyId: agencyIdOf(req), employeeId: employeeIdOf(req), role: req.user!.role });

// Public (customer app, no login needed to search)
bookingRouter.get('/trips/search', validate({ query: searchQuery }), async (req, res) => {
  res.json({ data: await booking.search(req.query as unknown as z.infer<typeof searchQuery>) });
});
bookingRouter.get('/trips/:id/seats', validate({ params: idParam }), async (req, res) => {
  res.json({ data: await booking.seatMap(String(req.params.id)) });
});

bookingRouter.use(requireAuth);

// Customer
// Who buys: a customer in the app, or a counter agent / branch manager (cash at the counter)
const buyer = (req: Request): tickets.Buyer =>
  req.user!.role === 'CUSTOMER'
    ? { userId: req.user!.id, role: 'CUSTOMER', agencyId: null, employeeId: null }
    : { userId: req.user!.id, role: req.user!.role, agencyId: agencyIdOf(req), employeeId: employeeIdOf(req) };

// One seat, never sold twice. Mobile Money: RESERVED until the phone approves; cash: at the counter, PAID at once.
bookingRouter.post('/tickets', requireRole('CUSTOMER', 'COUNTER_AGENT', 'BRANCH_MANAGER'), validate({ body: bookTicketSchema }), audit('booking.ticket_sale', (req) => req.body.paymentMethod), async (req, res) => {
  res.status(201).json({ data: await tickets.bookTicket(req.body, buyer(req)) });
});
bookingRouter.get('/tickets/mine', requireRole('CUSTOMER'), async (req, res) => {
  res.json({ data: await tickets.myTickets(req.user!.id) });
});
bookingRouter.get('/tickets/:id/pdf', requireRole('CUSTOMER', 'COUNTER_AGENT', 'BRANCH_MANAGER'), validate({ params: idParam }), async (req, res) => {
  const pdf = await tickets.ticketPdf(String(req.params.id), buyer(req));
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline; filename="transitpro-ticket.pdf"');
  res.send(pdf);
});
// The Pay screen asks until the ticket is PAID (a waiting Mobile Money payment is checked with Notch Pay)
bookingRouter.get('/tickets/:id', requireRole('CUSTOMER', 'COUNTER_AGENT', 'BRANCH_MANAGER', 'DRIVER'), validate({ params: idParam }), async (req, res) => {
  res.json({ data: await tickets.getTicket(String(req.params.id), buyer(req)) });
});
bookingRouter.post('/tickets/:id/cancel', requireRole('CUSTOMER', 'COUNTER_AGENT', 'BRANCH_MANAGER'), validate({ params: idParam }), audit('booking.ticket_cancel'), async (req, res) => {
  res.json({ data: await tickets.cancelTicket(String(req.params.id), buyer(req)) });
});
bookingRouter.post('/reviews', requireRole('CUSTOMER'), validate({ body: reviewTripSchema }), audit('booking.trip_review'), async (req, res) => {
  res.status(201).json({ data: await tickets.reviewTrip(req.body, req.user!.id) });
});

// Staff (driver / conductor app)
bookingRouter.post('/tickets/:code/board', requireRole('DRIVER', 'COUNTER_AGENT'), validate({ params: codeParam, body: boardTicketSchema }), audit('booking.ticket_board'), async (req, res) => {
  res.json({ data: await tickets.boardTicket(String(req.params.code), req.body.tripId, staff(req)) });
});

// Staff app: the driver's trips (before /trips/:id routes)
bookingRouter.get('/trips/driver', requireRole('DRIVER'), async (req, res) => {
  res.json({ data: await booking.driverTrips(staff(req)) });
});

// Agency web dashboard
bookingRouter.get('/routes', requireRole('BRANCH_MANAGER', 'COUNTER_AGENT', 'FLEET_MANAGER'), async (req, res) => {
  res.json({ data: await booking.listRoutes(agencyIdOf(req)) });
});
bookingRouter.post('/routes', requireRole('BRANCH_MANAGER'), validate({ body: createRouteSchema }), audit('booking.route_add', (req) => `${req.body.originCity} → ${req.body.destinationCity}`), async (req, res) => {
  res.status(201).json({ data: await booking.createRoute(req.body, agencyIdOf(req)) });
});
bookingRouter.get('/trips', requireRole('BRANCH_MANAGER', 'COUNTER_AGENT', 'FLEET_MANAGER'), validate({ query: tripListQuery }), async (req, res) => {
  res.json({ data: await booking.listTrips(req.query as unknown as z.infer<typeof tripListQuery>, staff(req)) });
});
// Refuses a bus that is not ACTIVE, a driver whose licence ends before arrival, a bus or driver already on the road
bookingRouter.post('/trips', requireRole('BRANCH_MANAGER'), validate({ body: createTripSchema }), audit('booking.trip_add'), async (req, res) => {
  res.status(201).json({ data: await booking.createTrip(req.body, staff(req)) });
});
// BOARDING → DEPARTED → ARRIVED: the driver of the trip, or a manager of its departure branch
bookingRouter.patch('/trips/:id/status', requireRole('BRANCH_MANAGER', 'DRIVER'), validate({ params: idParam, body: tripStatusSchema }), audit('booking.trip_status', (req) => req.body.status), async (req, res) => {
  res.json({ data: await booking.setTripStatus(String(req.params.id), req.body.status, staff(req)) });
});
// Web · Schedule: the week of the branch, with what needs attention
bookingRouter.get('/schedule', requireRole('BRANCH_MANAGER', 'FLEET_MANAGER'), validate({ query: scheduleQuery }), async (req, res) => {
  const { week } = req.query as unknown as z.infer<typeof scheduleQuery>;
  res.json({ data: await booking.schedule(week, staff(req)) });
});
