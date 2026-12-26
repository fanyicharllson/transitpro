import { Prisma, type Role } from '@prisma/client';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import type { BoardingResult, Ticket, TripReview } from '@contracts/api-types';
import { prisma } from '../../lib/prisma';
import { ticketCode } from '../../lib/codes';
import { badRequest, conflict, forbidden, notFound } from '../../lib/http-error';
import { agencyBadge } from '../../lib/agency-badge';
import * as finance from '../finance/finance.service';
import * as payments from '../payments/payments.service';
import { FRONT_ROWS, FRONT_ROW_EXTRA, SEATS_PER_ROW, SEAT_HELD, tripCode } from './booking.service';
import type { BookTicketInput } from './booking.schemas';

// Booking & Ticketing: selling a seat. The main transaction of the platform.
//
//   One seat, one ticket ... the trip is locked while a seat is sold, the seat is checked, then the ticket is
//                            created; the unique (tripId, seatNumber) index is the last guard. Two people
//                            pressing "Pay" for the same seat at the same second: one ticket, one "seat taken".
//   Mobile Money ........... the ticket is RESERVED (it holds the seat) until the payment succeeds: PAID, with
//                            its code and QR. A failed or expired payment cancels it and gives the seat back.
//   Cash ................... only at the counter: paid at once, counted in the seller's cash of the day (takenBy).
//   Prices ................. trip price, +500 FCFA in the first two rows, +150 FCFA booking fee for app tickets.

export const BOOKING_FEE = 150; // FCFA, online tickets only (TransitPro's revenue model)
const BOARDING_CLOSES_MIN = 15;
const CODE_TRIES = 3;

const ticketInclude = {
  trip: {
    include: {
      agency: { select: { id: true, slug: true, name: true, badgeUntil: true, ratingAvg: true } },
      originBranch: { select: { name: true, city: true } },
      destinationBranch: { select: { name: true, city: true } },
      bus: { select: { plateNumber: true, busClass: true } },
    },
  },
  payment: { select: { id: true, method: true, status: true, amount: true } },
} satisfies Prisma.TicketInclude;
type TicketFull = Prisma.TicketGetPayload<{ include: typeof ticketInclude }>;

export function toTicket(t: TicketFull): Ticket {
  const trip = t.trip;
  return {
    id: t.id,
    code: t.code,
    status: t.status,
    agency: agencyBadge(trip.agency),
    originCity: trip.originBranch.city,
    originBranch: trip.originBranch.name,
    destinationCity: trip.destinationBranch.city,
    destinationBranch: trip.destinationBranch.name,
    departureAt: trip.departureAt.toISOString(),
    arrivalEta: trip.arrivalEta.toISOString(),
    boardingClosesAt: new Date(trip.departureAt.getTime() - BOARDING_CLOSES_MIN * 60_000).toISOString(),
    seatNumber: t.seatNumber ?? t.releasedSeat ?? 0,
    busPlate: trip.bus.plateNumber,
    busClass: trip.bus.busClass,
    gate: null,
    passengerName: t.passengerName,
    price: t.price,
    bookingFee: t.bookingFee,
    payment: { method: t.payment?.method ?? 'CASH', status: t.payment?.status ?? 'PENDING' },
    reviewed: t.reviewed,
  };
}

// Who buys: a customer in the app, or a counter agent / branch manager at the counter
export interface Buyer {
  userId: string;
  role: Role;
  agencyId: string | null; // staff only
  employeeId: string | null; // staff only
}

const isCounter = (who: Buyer) => who.role !== 'CUSTOMER';
const isSeatTaken = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && String(e.meta?.target ?? '').includes('seatNumber');
const isCodeTaken = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && String(e.meta?.target ?? '').includes('code');

type SellableTrip = NonNullable<Awaited<ReturnType<typeof sellableTrip>>>;
type Sold = { ticketId: string; paymentId: string };
const seatTaken = (seat: number) => conflict(`Seat ${seat} was just taken: choose another one`);

// Cash only at the counter; Mobile Money needs the number that pays
function checkPayment(input: BookTicketInput, counter: boolean) {
  if (!counter && input.paymentMethod === 'CASH') throw badRequest('Pay with Mobile Money in the app, or buy the ticket at the counter', { paymentMethod: ['Mobile Money only in the app'] });
  if (input.paymentMethod !== 'CASH' && !input.payerPhone) throw badRequest('Give the Mobile Money number that pays', { payerPhone: ['Required for Mobile Money'] });
  payments.assertMethodAvailable(input.paymentMethod);
}

// A trip on sale (verified agency, ACTIVE bus, not gone yet); at the counter, a departure of the seller's branch
async function sellableTrip(input: BookTicketInput, who: Buyer) {
  const counter = isCounter(who);
  const trip = await prisma.trip.findFirst({
    where: { id: input.tripId, status: { in: ['SCHEDULED', 'BOARDING'] }, bus: { status: 'ACTIVE' }, agency: { status: 'APPROVED' } },
    include: { bus: { select: { capacity: true } }, agency: { select: { commissionRate: true } } },
  });
  if (!trip || (counter && trip.agencyId !== who.agencyId)) throw notFound('Trip', 'This trip is not on sale');
  if (trip.departureAt <= new Date()) throw conflict('This bus has already left');
  if (counter) await checkSellerBranch(who, trip);
  if (input.seatNumber > trip.bus.capacity) throw badRequest(`This bus has ${trip.bus.capacity} seats`, { seatNumber: [`Choose a seat from 1 to ${trip.bus.capacity}`] });
  return trip;
}

async function checkSellerBranch(who: Buyer, trip: { agencyId: string; originBranchId: string }) {
  const staff = await prisma.employee.findFirst({ where: { id: who.employeeId ?? '', agencyId: trip.agencyId }, select: { branchId: true } });
  if (!staff) throw forbidden('This account is not an employee of the agency');
  if (staff.branchId && staff.branchId !== trip.originBranchId) throw forbidden('Sell the tickets of the departures of your branch');
}

// The trip price, +500 in the first two rows; +150 booking fee for app tickets
function priceOf(trip: SellableTrip, seat: number, counter: boolean) {
  const front = Math.ceil(seat / SEATS_PER_ROW) <= FRONT_ROWS;
  return { price: trip.price + (front ? FRONT_ROW_EXTRA : 0), bookingFee: counter ? 0 : BOOKING_FEE };
}

// The sale itself, in one transaction: lock the trip, check the seat, create the ticket and its payment
function sellOnce(input: BookTicketInput, who: Buyer, trip: SellableTrip, money: { price: number; bookingFee: number }): Promise<Sold> {
  const cash = input.paymentMethod === 'CASH';
  const tripKey = 'trip:' + trip.id;
  return prisma.$transaction(async (tx) => {
    // One sale at a time on this trip: the second buyer of a seat waits, then finds it taken
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tripKey}))`;
    const held = await tx.ticket.findFirst({ where: { tripId: trip.id, seatNumber: input.seatNumber, ...SEAT_HELD }, select: { id: true } });
    if (held) throw seatTaken(input.seatNumber);
    const ticket = await tx.ticket.create({
      data: {
        code: ticketCode(),
        tripId: trip.id,
        passengerId: who.userId, // a walk-in passenger at the counter: the seller's account (passengerName is the passenger)
        passengerName: input.passengerName,
        passengerIdNumber: input.passengerIdNumber,
        seatNumber: input.seatNumber,
        ...money,
      },
    });
    const payment = await payments.create(tx, {
      agencyId: trip.agencyId,
      purpose: 'TICKET',
      method: input.paymentMethod,
      amount: money.price + money.bookingFee,
      commissionRate: trip.agency.commissionRate,
      payerPhone: cash ? undefined : input.payerPhone,
      payerId: who.userId,
      takenBy: cash ? { employeeId: who.employeeId!, branchId: trip.originBranchId } : undefined,
    });
    // Cash is paid at once; Mobile Money waits for the phone (payments' TICKET handler marks it PAID)
    const paid = payment.status === 'SUCCEEDED' ? { status: 'PAID' as const } : {};
    await tx.ticket.update({ where: { id: ticket.id }, data: { paymentId: payment.id, ...paid } });
    return { ticketId: ticket.id, paymentId: payment.id };
  });
}

// A random ticket code that already exists (very rare): sell again with a new code, a few times at most
async function sellWithFreshCode(sell: () => Promise<Sold>, seat: number, triesLeft = CODE_TRIES): Promise<Sold> {
  try {
    return await sell();
  } catch (e) {
    if (isSeatTaken(e)) throw seatTaken(seat);
    if (isCodeTaken(e) && triesLeft > 1) return sellWithFreshCode(sell, seat, triesLeft - 1);
    throw e;
  }
}

// POST /booking/tickets
export async function bookTicket(input: BookTicketInput, who: Buyer): Promise<Ticket> {
  const counter = isCounter(who);
  checkPayment(input, counter);
  const trip = await sellableTrip(input, who);
  const money = priceOf(trip, input.seatNumber, counter);
  const sold = await sellWithFreshCode(() => sellOnce(input, who, trip, money), input.seatNumber);
  if (input.paymentMethod !== 'CASH') await payments.start(sold.paymentId, `TransitPro ticket ${tripCode(trip.id)} seat ${input.seatNumber}`, input.passengerName);
  return toTicket(await prisma.ticket.findUniqueOrThrow({ where: { id: sold.ticketId }, include: ticketInclude }));
}

// The Mobile Money result: PAID (the QR is valid), or cancelled with its seat given back
payments.onSettled('TICKET', async (tx, payment, ok) => {
  const ticket = await tx.ticket.findFirst({ where: { paymentId: payment.id } });
  if (ticket?.status !== 'RESERVED') return; // cash: already PAID in the sale's own transaction
  await tx.ticket.update({
    where: { id: ticket.id },
    data: ok ? { status: 'PAID' } : { status: 'CANCELLED', seatNumber: null, releasedSeat: ticket.seatNumber },
  });
});

// GET /booking/tickets/:id: the passenger's own ticket, or any ticket of the agency for its staff.
// A ticket still waiting for Mobile Money asks Notch Pay first, so the Pay screen sees PAID quickly.
export async function getTicket(id: string, who: Buyer): Promise<Ticket> {
  const where: Prisma.TicketWhereInput = isCounter(who) ? { id, trip: { agencyId: who.agencyId ?? '' } } : { id, passengerId: who.userId };
  const ticket = await prisma.ticket.findFirst({ where, include: ticketInclude });
  if (!ticket) throw notFound('Ticket');
  if (ticket.status === 'RESERVED' && ticket.payment?.status === 'PENDING') {
    await payments.sync(ticket.payment.id);
    return toTicket(await prisma.ticket.findUniqueOrThrow({ where: { id }, include: ticketInclude }));
  }
  return toTicket(ticket);
}

const MY_TICKETS = 50;

// GET /booking/tickets/mine: upcoming trips first (soonest on top), then past ones (latest on top)
export async function myTickets(userId: string): Promise<Ticket[]> {
  const tickets = await prisma.ticket.findMany({ where: { passengerId: userId }, include: ticketInclude, orderBy: { trip: { departureAt: 'desc' } }, take: MY_TICKETS });
  const now = Date.now();
  const upcoming = tickets.filter((t) => t.trip.departureAt.getTime() >= now).reverse();
  const past = tickets.filter((t) => t.trip.departureAt.getTime() < now);
  return [...upcoming, ...past].map(toTicket);
}

export async function cancelTicket(id: string, who: Buyer): Promise<Ticket> {
  const where: Prisma.TicketWhereInput = isCounter(who)
    ? { id, trip: { agencyId: who.agencyId ?? '' } }
    : { id, passengerId: who.userId };
  const ticket = await prisma.ticket.findFirst({ where, include: ticketInclude });
  if (!ticket) throw notFound('Ticket');
  if (ticket.status === 'BOARDED' || ticket.status === 'REFUNDED') throw conflict('A ticket that has boarded or was already refunded cannot be cancelled');
  if (ticket.status === 'CANCELLED') throw conflict('This ticket is already cancelled');
  if (ticket.trip.departureAt <= new Date()) throw conflict('The trip has already departed: this ticket can no longer be cancelled');

  if (isCounter(who)) {
    const staff = await prisma.employee.findFirst({
      where: { id: who.employeeId ?? '', agencyId: who.agencyId ?? '' },
      select: { branchId: true },
    });
    if (!staff) throw forbidden('This account is not an employee of the agency');
    if (staff.branchId && staff.branchId !== ticket.trip.originBranchId) {
      throw forbidden('Cancel tickets only for the departures of your branch');
    }
  }
  if (ticket.payment?.status === 'PENDING') {
    await payments.sync(ticket.payment.id);
  }
  const fresh = await prisma.ticket.findFirst({ where, include: ticketInclude });
  if (!fresh) throw notFound('Ticket');
  if (fresh.payment?.status === 'PENDING') throw conflict('This Mobile Money payment is still pending');
  if (fresh.status === 'BOARDED' || fresh.status === 'REFUNDED' || fresh.status === 'CANCELLED') {
    throw conflict('This ticket changed in the meantime');
  }
  if (fresh.payment?.method === 'CASH' && who.role === 'CUSTOMER') {
    throw forbidden('Cash tickets must be cancelled by counter staff');
  }
  if (fresh.status !== 'PAID') throw conflict('This ticket cannot be cancelled');

  await prisma.$transaction(async (tx) => {
    const seat = fresh.seatNumber;
    const cancelled = await tx.ticket.updateMany({
      where: { id: fresh.id, status: 'PAID' },
      data: {
        status: 'CANCELLED',
        seatNumber: null,
        releasedSeat: seat,
      },
    });
    if (cancelled.count !== 1) throw conflict('This ticket changed in the meantime');

    if (fresh.payment?.method === 'CASH' && isCounter(who) && fresh.payment.status === 'SUCCEEDED') {
      await tx.payment.update({ where: { id: fresh.payment.id }, data: { status: 'REFUNDED', settledAt: new Date() } });
      await finance.recordCashRefund(tx, {
        employeeId: who.employeeId!,
        branchId: fresh.trip.originBranchId,
      }, {
        id: fresh.payment.id,
        purpose: 'TICKET',
        amount: fresh.payment.amount,
      });
    } else if (fresh.payment?.method !== 'CASH' && fresh.payment?.status === 'SUCCEEDED') {
      await tx.payment.update({
        where: { id: fresh.payment.id },
        data: { failureReason: 'REFUND_PENDING' },
      });
    }
  });
  return toTicket(await prisma.ticket.findUniqueOrThrow({ where: { id }, include: ticketInclude }));
}

export async function reviewTrip(input: { tripId: string; overall: number; onTime?: number; comfort?: number; parcels?: number; staff?: number; comment?: string }, userId: string): Promise<TripReview> {
  const ticket = await prisma.ticket.findFirst({
    where: { passengerId: userId, tripId: input.tripId, status: { in: ['BOARDED', 'PAID'] } },
    include: { trip: { select: { status: true, agencyId: true } } },
  });
  if (!ticket) throw forbidden('You can only review a trip you travelled on');
  if (ticket.trip.status !== 'ARRIVED') throw conflict('You can review this trip after it has arrived');

  try {
    const review = await prisma.$transaction(async (tx) => {
      const created = await tx.review.create({
        data: {
          agencyId: ticket.trip.agencyId,
          userId,
          tripId: input.tripId,
          overall: input.overall,
          onTime: input.onTime,
          comfort: input.comfort,
          parcels: input.parcels,
          staff: input.staff,
          comment: input.comment,
        },
      });
      const ratings = await tx.review.aggregate({
        where: { agencyId: ticket.trip.agencyId, tripId: { not: null } },
        _avg: { overall: true },
      });
      await tx.agency.update({
        where: { id: ticket.trip.agencyId },
        data: { ratingAvg: ratings._avg.overall ?? 0 },
      });
      await tx.ticket.updateMany({
        where: { passengerId: userId, tripId: input.tripId },
        data: { reviewed: true },
      });
      return created;
    });
    return {
      id: review.id,
      tripId: review.tripId ?? input.tripId,
      overall: review.overall,
      onTime: review.onTime,
      comfort: review.comfort,
      parcels: review.parcels,
      staff: review.staff,
      comment: review.comment,
      createdAt: review.createdAt.toISOString(),
    };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw conflict('You have already reviewed this trip');
    throw error;
  }
}

export async function boardTicket(code: string, tripId: string, ctx: { agencyId: string; employeeId: string; role: Role }): Promise<BoardingResult> {
  const ticket = await prisma.ticket.findFirst({
    where: { code, trip: { agencyId: ctx.agencyId } },
    include: { trip: { include: { driver: true } }, payment: true },
  });
  if (!ticket) throw notFound('Ticket');
  if (ticket.tripId !== tripId) return { ok: false, reason: 'WRONG_TRIP', message: 'This ticket belongs to another trip' };
  if (ticket.status === 'CANCELLED' || ticket.status === 'REFUNDED') return { ok: false, reason: 'CANCELLED', message: 'This ticket was cancelled', seatNumber: ticket.releasedSeat ?? undefined };
  if (ticket.status === 'BOARDED') {
    return {
      ok: false,
      reason: 'ALREADY_BOARDED',
      message: 'This ticket is already boarded',
      boardedAt: ticket.boardedAt?.toISOString(),
      seatNumber: ticket.seatNumber ?? undefined,
    };
  }
  if (ticket.status !== 'PAID') return { ok: false, reason: 'NOT_PAID', message: 'This ticket is not paid', seatNumber: ticket.seatNumber ?? undefined };
  if (ctx.role === 'DRIVER' && ticket.trip.driverId !== ctx.employeeId) throw forbidden('This is not your trip');
  if (ctx.role === 'COUNTER_AGENT') {
    const staff = await prisma.employee.findFirst({ where: { id: ctx.employeeId, agencyId: ctx.agencyId }, select: { branchId: true } });
    if (!staff?.branchId || staff.branchId !== ticket.trip.originBranchId) throw forbidden('Boarding is handled by the departure branch');
  }
  if (ticket.trip.status === 'DEPARTED') return { ok: false, reason: 'TRIP_DEPARTED', message: 'The trip has already departed' };
  if (ticket.trip.status !== 'BOARDING') return { ok: false, reason: 'TRIP_NOT_BOARDING', message: 'Boarding has not started for this trip' };
  if (ticket.trip.departureAt.getTime() - Date.now() < BOARDING_CLOSES_MIN * 60_000) return { ok: false, reason: 'BOARDING_CLOSED', message: 'Boarding is closed' };

  const boardedAt = new Date();
  const boarded = await prisma.ticket.updateMany({
    where: { id: ticket.id, status: 'PAID' },
    data: { status: 'BOARDED', boardedAt },
  });
  if (boarded.count !== 1) throw conflict('This ticket changed in the meantime');
  const [sold, onBoard] = await Promise.all([
    prisma.ticket.count({ where: { tripId: tripId, status: { in: ['PAID', 'BOARDED'] } } }),
    prisma.ticket.count({ where: { tripId: tripId, status: 'BOARDED' } }),
  ]);
  return {
    ok: true,
    ticketCode: ticket.code,
    passengerName: ticket.passengerName,
    seatNumber: ticket.seatNumber!,
    boardedAt: boardedAt.toISOString(),
    passengers: { boarded: onBoard, sold },
  };
}

export async function ticketPdf(id: string, who: Buyer): Promise<Buffer> {
  const where: Prisma.TicketWhereInput = isCounter(who)
    ? { id, trip: { agencyId: who.agencyId ?? '' } }
    : { id, passengerId: who.userId };
  const ticket = await prisma.ticket.findFirst({ where, include: ticketInclude });
  if (!ticket) throw notFound('Ticket');
  if (ticket.status !== 'PAID' && ticket.status !== 'BOARDED') throw conflict('A PDF is available only for a paid ticket');
  const qr = await QRCode.toDataURL(ticket.code, { margin: 1, width: 240 });

  const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `TransitPro ticket ${ticket.code}`, Author: 'TransitPro' } });
  const chunks: Buffer[] = [];
  const finished = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  doc.font('Helvetica-Bold').fontSize(24).fillColor('#0e1726').text('Transit', { continued: true }).fillColor('#1e4fd8').text('Pro');
  doc.moveDown();
  doc.font('Helvetica-Bold').fontSize(18).fillColor('#0e1726').text('Electronic ticket');
  doc.moveDown();
  doc.font('Helvetica').fontSize(11).fillColor('#5b6576');
  doc.text(`Ticket: ${ticket.code}`);
  doc.text(`Passenger: ${ticket.passengerName}`);
  doc.text(`Agency: ${ticket.trip.agency.name}`);
  doc.text(`Route: ${ticket.trip.originBranch.city} - ${ticket.trip.destinationBranch.city}`);
  doc.text(`Departure: ${ticket.trip.departureAt.toLocaleString('en-GB', { timeZone: 'Africa/Douala' })}`);
  doc.text(`Seat: ${ticket.seatNumber ?? ticket.releasedSeat}`);
  doc.text(`Bus: ${ticket.trip.bus.plateNumber}`);
  doc.text(`Status: ${ticket.status}`);
  doc.moveDown();
  doc.font('Helvetica-Bold').fontSize(12).fillColor('#0e1726').text(`Paid: ${ticket.price + ticket.bookingFee} FCFA`);
  doc.moveDown();
  doc.image(qr, doc.page.width - doc.page.margins.right - 130, doc.y, { width: 130, height: 130 });
  doc.moveDown(8);
  doc.moveDown();
  doc.font('Helvetica').fontSize(9).fillColor('#5b6576').text('Present this ticket and your identity document at boarding.');
  doc.end();
  return finished;
}
