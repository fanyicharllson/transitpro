// Example data for every type in api-types.d.ts, copied from the design screens.
//
// UI (Adrien, Fidel, Lead): show these on your screens until the real endpoint is ready,
//   then replace the mock with api('/...'). The shape is identical, so nothing else changes.
// Server (Joy, Sweet): this is exactly what your endpoint must return inside { data }.
import type {
  AgencyBadge,
  AgencyListItem,
  AgencyProfile,
  BusRow,
  EmployeeRow,
  FinanceSummary,
  InvitePreview,
  MaintenanceRecord,
  Me,
  Paginated,
  ParcelTracking,
  RemittanceRow,
  Review,
  ScheduleTrip,
  ScheduleWeek,
  SeatMap,
  Ticket,
  TripSearchResult,
} from './api-types';

const page = <T>(items: T[]): Paginated<T> => ({ items, page: 1, limit: 20, total: items.length });

export const etoile: AgencyBadge = {
  id: 'ag_etoile',
  slug: 'etoile-voyages',
  name: 'Étoile Voyages',
  initials: 'ÉV',
  color: '#F5C46B',
  verified: true,
  rating: 4.6,
};

const sanaga: AgencyBadge = { id: 'ag_sanaga', slug: 'sanaga-express', name: 'Sanaga Express', initials: 'SE', color: '#B9CBFA', verified: true, rating: 4.2 };
const mungo: AgencyBadge = { id: 'ag_mungo', slug: 'mungo-lines', name: 'Mungo Lines', initials: 'ML', color: '#A7E3C1', verified: true, rating: 4.4 };

// ── Auth ──
export const meCustomer: Me = {
  id: 'usr_marie',
  fullName: 'Marie Ekane',
  email: 'customer@transitpro.test',
  phone: '+237677181890',
  role: 'CUSTOMER',
  agencyId: null,
  agency: null,
  employee: null,
  masterAdmin: false,
};

export const meCourier: Me = {
  id: 'usr_bernard',
  fullName: 'Bernard Atangana',
  email: 'courier@etoile.test',
  phone: '+237690000005',
  role: 'COURIER',
  agencyId: 'ag_etoile',
  agency: { id: 'ag_etoile', name: 'Étoile Voyages', status: 'APPROVED', rejectionReason: null, suspensionReason: null, badgeUntil: null },
  employee: { id: 'emp_bernard', jobTitle: 'Courier', branchId: 'br_mvan', active: true },
  masterAdmin: false,
};

// ── Agencies ──
export const agencies: Paginated<AgencyListItem> = page([
  { ...etoile, reviewCount: 1240, cities: ['Douala', 'Yaoundé', 'Bafoussam'] },
  { ...mungo, reviewCount: 860, cities: ['Douala', 'Yaoundé', 'Kribi'] },
  { ...sanaga, reviewCount: 2105, cities: ['Yaoundé', 'Bertoua', 'Ngaoundéré'] },
]);

export const agencyProfile: AgencyProfile = {
  ...etoile,
  reviewCount: 1240,
  cities: ['Douala', 'Yaoundé', 'Bafoussam'],
  verifiedAt: '2026-10-12T09:00:00.000Z',
  since: 2019,
  branchCount: 4,
  busCount: 19,
  classes: ['VIP', 'CLASSIC'],
  ratings: { onTime: 4.5, comfort: 4.7, parcels: 4.6, staff: 4.4 },
  departuresToday: [
    { tripId: 'trp_0800', departureAt: '2026-11-03T07:00:00.000Z', destinationCity: 'Yaoundé', price: 6000 },
    { tripId: 'trp_1030', departureAt: '2026-11-03T09:30:00.000Z', destinationCity: 'Bafoussam', price: 5500 },
  ],
  latestReview: { authorName: 'Carine N.', comment: 'Left on time and my parcel reached Bafoussam still sealed.', tripCode: 'TR-0802' },
};

// ── Booking ──
export const tripSearchResults: TripSearchResult[] = [
  { tripId: 'trp_0600', agency: sanaga, originCity: 'Douala', destinationCity: 'Yaoundé', departureAt: '2026-11-03T05:00:00.000Z', arrivalEta: '2026-11-03T09:00:00.000Z', durationMinutes: 240, busClass: 'CLASSIC', price: 4000, seatsLeft: 23, tag: 'CHEAPEST' },
  { tripId: 'trp_0800', agency: etoile, originCity: 'Douala', destinationCity: 'Yaoundé', departureAt: '2026-11-03T07:00:00.000Z', arrivalEta: '2026-11-03T11:00:00.000Z', durationMinutes: 240, busClass: 'VIP', price: 6000, seatsLeft: 8, tag: 'BEST_RATED' },
  { tripId: 'trp_0900', agency: mungo, originCity: 'Douala', destinationCity: 'Yaoundé', departureAt: '2026-11-03T08:00:00.000Z', arrivalEta: '2026-11-03T11:50:00.000Z', durationMinutes: 230, busClass: 'VIP', price: 6500, seatsLeft: 3, tag: 'FASTEST' },
];

const taken = [1, 2, 3, 6, 7, 9, 10, 15, 16, 18, 21, 22, 23, 27, 30, 31, 33, 34];
export const seatMap: SeatMap = {
  tripId: 'trp_0800',
  busPlate: 'CE 118 KD',
  busClass: 'VIP',
  price: 6000,
  frontRowExtra: 500,
  rows: 9,
  seatsPerRow: 4,
  seats: Array.from({ length: 36 }, (_, i) => ({ number: i + 1, row: Math.floor(i / 4) + 1, taken: taken.includes(i + 1), front: i < 8 })),
};

export const ticket: Ticket = {
  id: 'tkt_58104',
  code: 'TK-58104',
  status: 'PAID',
  agency: etoile,
  originCity: 'Douala',
  originBranch: 'Akwa',
  destinationCity: 'Yaoundé',
  destinationBranch: 'Mvan',
  departureAt: '2026-11-03T07:00:00.000Z',
  arrivalEta: '2026-11-03T11:00:00.000Z',
  boardingClosesAt: '2026-11-03T06:45:00.000Z',
  seatNumber: 14,
  busPlate: 'CE 118 KD',
  busClass: 'VIP',
  gate: 'B',
  passengerName: 'Marie Ekane',
  price: 6000,
  bookingFee: 150,
  payment: { method: 'MTN_MOMO', status: 'SUCCEEDED' },
  reviewed: false,
};

// GET /booking/tickets/mine — "upcoming first (soonest on top), then past ones" (docs/API.md).
// Dates are relative to now so My trips / Cancel / Rate always demo correctly, whenever this runs.
const day = 86_400_000;
const inDays = (n: number) => new Date(Date.now() + n * day).toISOString();
export const tickets: Ticket[] = [
  { ...ticket, id: 'tkt_60201', code: 'TK-60201', status: 'PAID', departureAt: inDays(2), arrivalEta: inDays(2.2), boardingClosesAt: inDays(1.99), seatNumber: 22, reviewed: false },
  { ...ticket, id: 'tkt_60144', code: 'TK-60144', status: 'PAID', agency: sanaga, departureAt: inDays(9), arrivalEta: inDays(9.3), boardingClosesAt: inDays(8.99), seatNumber: 8, busClass: 'CLASSIC', price: 4000, reviewed: false },
  { ...ticket, id: 'tkt_59830', code: 'TK-59830', status: 'BOARDED', agency: mungo, departureAt: inDays(-6), arrivalEta: inDays(-5.8), boardingClosesAt: inDays(-6.01), seatNumber: 11, reviewed: false },
  { ...ticket, id: 'tkt_58104', status: 'BOARDED', departureAt: inDays(-21), arrivalEta: inDays(-20.8), boardingClosesAt: inDays(-21.01), reviewed: true },
  { ...ticket, id: 'tkt_57711', code: 'TK-57711', status: 'CANCELLED', agency: sanaga, departureAt: inDays(-3), arrivalEta: inDays(-2.8), boardingClosesAt: inDays(-3.01), seatNumber: 30, reviewed: false },
];

export const review: Review = {
  id: 'rev_58104',
  ticketId: 'tkt_58104',
  overallStars: 5,
  onTimeStars: 5,
  comfortStars: 4,
  staffStars: 5,
  comment: 'Bus left on time and the driver was careful. Would book again.',
  createdAt: '2026-11-03T12:30:00.000Z',
};

// ── HR ──
export const employees: Paginated<EmployeeRow> = page([
  { id: 'emp_jean', fullName: 'Jean Fotso', email: 'driver@etoile.test', phone: '+237690000004', role: 'DRIVER', jobTitle: 'Driver', branchName: 'Akwa', active: true, licenceExpiresAt: '2026-11-28T00:00:00.000Z', licenceExpiringSoon: true },
  { id: 'emp_bernard', fullName: 'Bernard Atangana', email: 'courier@etoile.test', phone: '+237690000005', role: 'COURIER', jobTitle: 'Courier', branchName: 'Mvan', active: true, licenceExpiresAt: null, licenceExpiringSoon: false },
  { id: 'emp_carine', fullName: 'Carine Ndoumbe', email: 'agent@etoile.test', phone: '+237690000003', role: 'COUNTER_AGENT', jobTitle: 'Counter agent', branchName: 'Akwa', active: true, licenceExpiresAt: null, licenceExpiringSoon: false },
]);

export const invitePreview: InvitePreview = {
  agencyName: 'Étoile Voyages',
  agencyInitials: 'ÉV',
  fullName: 'Bernard Atangana',
  email: 'b.atangana@etoilevoyages.cm',
  role: 'COURIER',
  branchName: 'Yaoundé · Mvan',
  invitedBy: 'Alice Ngo',
  expiresAt: '2026-11-08T18:00:00.000Z',
};

// ── Fleet ──
export const buses: Paginated<BusRow> = page([
  { id: 'bus_ce482', plateNumber: 'CE 482 AB', model: 'Mercedes Tourismo', capacity: 70, busClass: 'VIP', status: 'ACTIVE', odometerKm: 412380, nextServiceDue: '2026-11-05T00:00:00.000Z', serviceDueSoon: true, fuelLitersPer100Km: 28 },
  { id: 'bus_ce118', plateNumber: 'CE 118 KD', model: 'Yutong ZK6122', capacity: 70, busClass: 'VIP', status: 'ACTIVE', odometerKm: 198440, nextServiceDue: '2026-12-20T00:00:00.000Z', serviceDueSoon: false, fuelLitersPer100Km: 26 },
  { id: 'bus_lt903', plateNumber: 'LT 903 AA', model: 'Toyota Coaster', capacity: 30, busClass: 'CLASSIC', status: 'IN_MAINTENANCE', odometerKm: 301220, nextServiceDue: null, serviceDueSoon: false, fuelLitersPer100Km: 15 },
]);

export const maintenanceRecord: MaintenanceRecord = {
  id: 'mnt_001',
  busId: 'bus_ce482',
  busPlate: 'CE 482 AB',
  type: 'SCHEDULED_SERVICE',
  description: 'Oil change, brake pads, tyre check',
  cost: 185000,
  startedAt: '2026-11-05T07:00:00.000Z',
  completedAt: null,
  tripsBlocked: 4,
};

// ── Finance ──
export const financeSummary: FinanceSummary = {
  period: 'week',
  from: '2026-12-06T23:00:00.000Z',
  to: '2026-12-13T23:00:00.000Z',
  revenue: 16900000,
  ticketRevenue: 13100000,
  parcelRevenue: 3800000,
  ticketsSold: 2140,
  changeVsPreviousPercent: 12,
  expenses: { total: 4100000, fuel: 2200000, maintenance: 1400000, salary: 0, other: 500000 },
  margin: 12800000,
  marginPercent: 76,
  platformFees: 1690000,
  cashToHandIn: { amount: 310500, people: 3 },
};

export const remittances: RemittanceRow[] = [
  { id: 'rem_1', employeeId: 'emp_carine', employeeName: 'Carine Ndoumbe', role: 'COUNTER_AGENT', jobTitle: 'Counter agent', branchName: 'Akwa', day: '2026-12-07', amountDue: 145000, amountRemitted: 0, status: 'OPEN', breakdown: { tickets: 96000, parcelFees: 49000, cashOnDelivery: 0 }, note: null, closedBy: null, closedAt: null },
  { id: 'rem_2', employeeId: 'emp_bernard', employeeName: 'Bernard Atangana', role: 'COURIER', jobTitle: 'Courier', branchName: 'Mvan', day: '2026-12-07', amountDue: 67000, amountRemitted: 0, status: 'OPEN', breakdown: { tickets: 0, parcelFees: 0, cashOnDelivery: 67000 }, note: null, closedBy: null, closedAt: null },
  { id: 'rem_3', employeeId: 'emp_alice', employeeName: 'Alice Ngo', role: 'BRANCH_MANAGER', jobTitle: 'Branch manager', branchName: 'Akwa', day: '2026-12-07', amountDue: 22000, amountRemitted: 22000, status: 'SETTLED', breakdown: { tickets: 22000, parcelFees: 0, cashOnDelivery: 0 }, note: null, closedBy: 'Alice Ngo', closedAt: '2026-12-07T17:40:00.000Z' },
];

// ── Parcels ──
export const parcelTracking: ParcelTracking = {
  trackingCode: 'TP-DLA-48230',
  status: 'OUT_FOR_DELIVERY',
  from: { city: 'Douala', branch: 'Akwa' },
  to: { city: 'Yaoundé', branch: 'Mvan' },
  homeDelivery: true,
  sealNumber: 'S-0061',
  photoCount: 2,
  events: [
    { type: 'REGISTERED', city: 'Douala', at: '2026-11-02T06:20:00.000Z' },
    { type: 'LOADED', city: 'Douala', at: '2026-11-02T07:00:00.000Z' },
    { type: 'ARRIVED', city: 'Yaoundé', at: '2026-11-02T11:10:00.000Z' },
    { type: 'HANDED_TO_COURIER', city: 'Yaoundé', at: '2026-11-02T12:05:00.000Z' },
  ],
};

// ── Schedule (Web · Schedule, week of 7 to 13 December 2026, from Douala · Akwa) ──
const bus = (id: string, plateNumber: string, capacity: number, status: ScheduleTrip['bus']['status'] = 'ACTIVE') => ({ id, plateNumber, capacity, status });
const lt214 = bus('bus_lt214', 'LT 214 CE', 70);
const ce077 = bus('bus_ce077', 'CE 077 PL', 70);
const ce118 = bus('bus_ce118', 'CE 118 KD', 70);
const lt903 = bus('bus_lt903', 'LT 903 AA', 30, 'IN_MAINTENANCE');
const lt551 = bus('bus_lt551', 'LT 551 BT', 70);
const lt330 = bus('bus_lt330', 'LT 330 MN', 70);
const jean = { id: 'emp_jean', name: 'Jean Fotso' };
const paul = { id: 'emp_paul', name: 'Paul Mbarga' };
const serge = { id: 'emp_serge', name: 'Serge Nono' };
// "Mon 7, 06:00" in Douala (UTC+1) → ISO
const at = (day: number, hhmm: string, plusMinutes = 0) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(2026, 11, day, h - 1, m + plusMinutes)).toISOString();
};
// One departure of a route: [id, day of December, time, bus, driver, seats sold, parcels loaded]
type Departure = [string, number, string, ScheduleTrip['bus'], ScheduleTrip['driver'], number, number?];
const trips = (route: { minutes: number; arrivalBranch: string; price: number }, list: Departure[]): ScheduleTrip[] =>
  list.map(([id, day, time, b, driver, seatsSold, parcelsLoaded = 0]) => ({
    id, departureAt: at(day, time), arrivalEta: at(day, time, route.minutes), arrivalBranch: route.arrivalBranch, bus: b, driver, price: route.price, seatsSold, parcelsLoaded, status: 'SCHEDULED',
  }));

export const scheduleWeek: ScheduleWeek = {
  weekStart: '2026-12-07',
  branch: { id: 'br_akwa', name: 'Akwa', city: 'Douala' },
  routes: [
    {
      id: 'rt_yde', originCity: 'Douala', destinationCity: 'Yaoundé', durationMinutes: 240, basePrice: 6000,
      trips: trips({ minutes: 240, arrivalBranch: 'Mvan', price: 6000 }, [
        ['tr_1', 7, '06:00', lt214, paul, 70, 21],
        ['tr_2', 7, '12:00', ce077, jean, 41, 8],
        ['tr_3', 8, '06:00', lt214, paul, 65, 15],
        ['tr_4', 10, '08:00', lt330, jean, 58, 12],
        ['tr_5', 10, '12:00', ce077, null, 22],
        ['tr_6', 12, '06:00', lt214, paul, 34, 5],
      ]),
    },
    {
      id: 'rt_baf', originCity: 'Douala', destinationCity: 'Bafoussam', durationMinutes: 300, basePrice: 7000,
      trips: trips({ minutes: 300, arrivalBranch: 'Bafoussam', price: 7000 }, [
        ['tr_7', 7, '08:00', ce118, serge, 62, 9],
        ['tr_8', 8, '08:00', ce118, serge, 43, 4],
        ['tr_9', 11, '08:00', ce118, serge, 20],
      ]),
    },
    {
      id: 'rt_kri', originCity: 'Douala', destinationCity: 'Kribi', durationMinutes: 180, basePrice: 5000,
      trips: trips({ minutes: 180, arrivalBranch: 'Kribi', price: 5000 }, [
        ['tr_10', 7, '09:30', lt903, jean, 18, 6],
        ['tr_11', 9, '09:30', lt903, jean, 11],
        ['tr_12', 11, '09:30', lt903, jean, 7],
      ]),
    },
    {
      id: 'rt_bam', originCity: 'Douala', destinationCity: 'Bamenda', durationMinutes: 420, basePrice: 9000,
      trips: trips({ minutes: 420, arrivalBranch: 'Bamenda', price: 9000 }, [
        ['tr_13', 7, '15:00', lt551, serge, 29, 3],
        ['tr_14', 9, '15:00', lt551, null, 14],
      ]),
    },
  ],
  attention: [
    { kind: 'BUS_IN_MAINTENANCE', message: 'LT 903 AA has 3 Kribi trips this week: give them another bus', tripIds: ['tr_10', 'tr_11', 'tr_12'] },
    { kind: 'NO_DRIVER', message: 'Thu 12:00 to Yaoundé and Wed 15:00 to Bamenda', tripIds: ['tr_5', 'tr_14'] },
    { kind: 'LICENCE_EXPIRES', message: 'Serge Nono: driving licence ends on 18 Dec', tripIds: [] },
    { kind: 'SERVICE_DUE', message: 'LT 551 BT service on Wed 9 Dec, it drives Wed 15:00', tripIds: ['tr_14'] },
  ],
};
