# TransitPro API contract

> **Version:** the address is `/api/v1/...` (`/api/...` still works, it is the same v1). **Swagger:** `/api/v1/docs/`, built from the code, always up to date.
> New (30 Nov 2026): `GET /audit/mine` (owner), `GET /audit/admin` (TransitPro team), `POST /agencies/admin` (add a client agency), `GET /health/ready`.
> A sensitive route takes `audit('module.action')` after its role check (`server/src/lib/audit.ts`).

Base URL: `http://localhost:4000/api` (dev). Web dev server proxies `/api` to it.

This file is the agreement between the server, the web dashboard and the mobile app. **Change it before you change an endpoint**, and tell the people whose screens use it.

**Exact response fields:** [contracts/api-types.d.ts](../contracts/api-types.d.ts) (one type per endpoint, with the screen that shows it).
**Example values from the design:** [contracts/mocks.ts](../contracts/mocks.ts). The server must return exactly this shape; the screens use these mocks until the endpoint is ready.

## Conventions

| Topic | Rule |
|---|---|
| Auth | httpOnly cookie `tp_session` (7 days), set by every route that logs someone in (see Auth below). Clients send `credentials: 'include'`. Never store a token yourself. |
| Success | `200/201 { "data": <object or array> }` |
| Error | `{ "error": { "code": "VALIDATION_ERROR", "message": "Some fields are invalid", "details": {...} } }` |
| Codes | `400 BAD_REQUEST / VALIDATION_ERROR / BAD_JSON`, `401 UNAUTHORIZED`, `403 FORBIDDEN / BAD_ORIGIN`, `404 NOT_FOUND`, `409 CONFLICT`, `413 TOO_LARGE`, `415 UNSUPPORTED_MEDIA_TYPE`, `429 TOO_MANY_REQUESTS`, `501 NOT_IMPLEMENTED` |
| Writes | POST / PUT / PATCH / DELETE bodies must be `Content-Type: application/json`, max 100 kb |
| Lists | `?page=1&limit=20` → `{ "data": { "items": [...], "page": 1, "limit": 20, "total": 134 } }` |
| Money | Integer FCFA (`6000`, never `6000.00`) |
| Dates | ISO 8601 UTC strings (`2026-11-03T07:00:00.000Z`) |
| IDs | cuid strings |

Roles: `CUSTOMER, COUNTER_AGENT, DRIVER, COURIER, BRANCH_MANAGER, FLEET_MANAGER, HR_OFFICER, ACCOUNTANT, AGENCY_OWNER, PLATFORM_ADMIN`.
`AGENCY_OWNER` passes every staff role check inside their agency (never the `PLATFORM_ADMIN` ones), `PLATFORM_ADMIN` everywhere.
Staff of an agency that is not `APPROVED` can log in, but every agency route answers `403` ("Your agency is waiting for verification by TransitPro").

Messages: all codes and notices go by **email**, sent from the project Gmail account (Gmail SMTP, free, ~500 a day, to any address). No SMS: no free provider reaches Cameroon numbers.

| Email | Sent when | Module file |
|---|---|---|
| Welcome | `/auth/register`, first `/auth/google` | `auth.emails.ts` |
| Reset code (6 digits, 10 min) | `/auth/password/forgot` | `auth.emails.ts` |
| Password changed (security notice) | `/auth/password/reset`, `/auth/password/change` | `auth.emails.ts` |
| Application received (documents list) | `/agencies/register`, to the owner | `agencies.emails.ts` |
| Agency verified / not verified (with reason) | admin approve / reject, to the agency contact | `agencies.emails.ts` |

New emails (staff invite, ticket, parcel...): write them in `<module>.emails.ts` like `auth.emails.ts`, then `queueEmail(yourEmail(...))` in the service. Never build HTML yourself.

Status: ✅ built · 🧱 stub (returns 501, owner builds it)

---

## Auth · Lead

| Method | Path | Who | Body | Returns | Screen | Status |
|---|---|---|---|---|---|---|
| POST | `/auth/register` | public | `fullName, email, phone, password` | `201 { user }` + cookie | Mobile · Create account | ✅ |
| POST | `/auth/login` | public | `email, password` | `{ user }` + cookie | Mobile · Log in, Web · Sign in | ✅ |
| POST | `/auth/google` | public | `idToken` (from Google on the device) | `{ user }` + cookie | Continue with Google | ✅ tested with a real Google account |
| POST | `/auth/password/forgot` | public | `email` | `{ ok: true }`, 6-digit code by **email** | Forgot password | ✅ |
| POST | `/auth/password/reset` | public | `email, code, password` | `{ user }` + cookie | Forgot password · new password | ✅ |
| POST | `/auth/password/change` | logged in | `currentPassword, newPassword` | `{ user }` + fresh cookie | Profile · Security | ✅ |
| POST | `/auth/logout` | any | – | clears cookie | Profile, sidebar Log out | ✅ |
| POST | `/auth/logout-all` | logged in | – | ends every session of this user on all devices | Profile | ✅ |
| GET | `/auth/me` | logged in | – | user + agency (with `status`) + employee | app start | ✅ |

**Rules every screen must know**

| Situation | What the server does | What the screen shows |
|---|---|---|
| App starts | – | Call `GET /auth/me`. `401` → login screen. `role` = `CUSTOMER` → customer screens, any other role → staff screens. |
| Wrong email **or** password | `401` "Wrong email or password" (same message, so emails can't be guessed) | the message |
| Email or phone already used | `409` | "Log in instead?" |
| Bad fields | `400 VALIDATION_ERROR`, `details` = `{ field: [messages] }` | the message under each field |
| Passwords | 8 to 72 characters | – |
| Phones | spaces, dots and dashes are removed (`+237 6 70 00 00 00` → `+237670000000`) | – |
| Forgot password | always `{ ok: true }`, even for an unknown email. Code: 6 digits, **10 min**, 5 wrong tries, works once | "If this email has an account, we sent you a code. Check your inbox and spam." |
| Reset or change password | every **other** device is logged out | – |
| Any `401` later | the cookie is gone or ended | go back to the login screen |
| 10 login / sign-up / reset tries in 15 min from one IP | `429` | "Too many tries, wait a few minutes" |
| Dev testing | without `SMTP_USER` / `SMTP_PASS`, emails are printed in the **server terminal**, not sent | read the code there |

**Google sign-in for the apps**
- Web client ID (Google Cloud project `transitpro-514302`, client "TransitPro Web"): `556994393607-5l8a2rpeb7qv82ql30mu3pbrn56404c6.apps.googleusercontent.com`. It is public (it ships in the apps), not a secret.
- Web: done in `web/src/modules/auth/GoogleButton.tsx` (Google Identity Services button, sends `credential` as `idToken`). Allowed origins: `http://localhost:5173`, `http://localhost:8081`. A new domain must be added to the client's origins first.
- Mobile: use the **same web client ID** as `webClientId` in the Google sign-in library; the Android/iOS clients are created when the app has its package name (needs a development build, not Expo Go).
- The Google app is in **Testing**: only test users can sign in (Google Cloud > Google Auth Platform > Audience > Test users). Publishing needs a home page and privacy policy on our own domain.

## Agencies (SaaS) · Lead

| Method | Path | Who | Body / purpose | Returns | Screen | Status |
|---|---|---|---|---|---|---|
| GET | `/agencies` | public | Verified agencies only, `?q=&sort=rating\|name&page=&limit=` | `Paginated<AgencyListItem>` | Customer · Verified agencies | ✅ |
| GET | `/agencies/:slug` | public | Profile, rating breakdown, today's departures | `AgencyProfile` | Customer · Agency profile | ✅ |
| POST | `/agencies/register` | public | `{ agency: { name, headOffice, phone, email, rccmNumber?, niuNumber? }, owner: { fullName, email, phone, password } }` | `201 AgencyRegistered` + cookie (owner logged in, agency `PENDING`) | Web · Register your agency | ✅ |
| GET | `/agencies/me/documents` | AGENCY_OWNER | The agency's documents (never the storage URL) | `AgencyDocumentView[]` | Web · Pending page, Settings | ✅ |
| PUT | `/agencies/me/documents/:type` | AGENCY_OWNER (PENDING, REJECTED or APPROVED) | **Body = the file itself**, `Content-Type` image/jpeg, png, webp or application/pdf, max 5 MB. `:type` = RCCM, NIU, OWNER_CNI_FRONT, OWNER_CNI_BACK, TRANSPORT_LICENCE. Again = replaces (the old file is deleted) | `AgencyDocumentView` | Web · Pending page, Settings | ✅ |
| GET | `/agencies/documents/:id/file` | the agency's owner, PLATFORM_ADMIN | Streams the file (anyone else: 404) | the file | Web · Open | ✅ |
| POST | `/agencies/me/resubmit` | AGENCY_OWNER of a REJECTED agency | Documents fixed: back to PENDING | | Web · Pending page | ✅ |
| GET | `/agencies/me/badge` | AGENCY_OWNER | Optional paid Verified badge: price, months, active until, last payment | `BadgeStatus` | Web · Settings, pending page | ✅ |
| POST | `/agencies/me/badge` | AGENCY_OWNER (not suspended) | `{ method: MTN_MOMO \| ORANGE_MONEY, payerPhone }` → MoMo prompt. Confirmed = badge for `BADGE_MONTHS` (12). Bought while PENDING = checked first. Renew in the last 2 months | `201 BadgeStatus` | Web · Settings, pending page | ✅ |
| PUT | `/agencies/me/payout-account` | AGENCY_OWNER | `{ name, phone, channel: cm.mtn \| cm.orange }` (operator must match the number). A new number starts a 24 h hold on withdrawals | `PayoutAccount` | Web · Settings | ✅ |
| GET/POST | `/agencies/me/branches` | any staff / owner | Branches | `BranchRow[]` | Web · Branches, register parcel | ✅ |
| GET | `/agencies/admin/overview` | PLATFORM_ADMIN | Agencies by status, parcels, payment volume and commission (7 days), latest sign-ups | `PlatformOverview` | Web · TransitPro overview | ✅ |
| GET | `/agencies/admin/pending` | PLATFORM_ADMIN | Waiting for verification, oldest first | `PendingAgency[]` | Platform admin | ✅ |
| POST | `/agencies/admin/:id/approve` | PLATFORM_ADMIN | – (email to the agency) | `{ id, name, slug, status }` | Platform admin | ✅ |
| POST | `/agencies/admin/:id/reject` | PLATFORM_ADMIN | `{ reason }` (email to the agency) | `{ id, name, slug, status }` | Platform admin | ✅ |
| GET | `/agencies/admin/list?status=&q=&page=` | PLATFORM_ADMIN | Every agency with counts (branches, staff, parcels, documents) | `Paginated<AdminAgencyRow>` | Web · All agencies | ✅ |
| GET | `/agencies/admin/:id` | PLATFORM_ADMIN | Documents, owner, money, payout account | `AdminAgencyDetail` | Web · Agency detail | ✅ |
| POST | `/agencies/admin/:id/suspend` · `/reactivate` | PLATFORM_ADMIN | `{ reason }` / – (email to the agency). Suspended = its staff blocked at once | `{ id, name, slug, status }` | Web · Agency detail | ✅ |
| GET | `/agencies/admin/payments?status=&method=&purpose=&q=&page=` | PLATFORM_ADMIN | Every payment of the platform | `Paginated<AdminPaymentRow>` | Web · Payments | ✅ |

Web dashboard after login: if `me.agency.status` is `PENDING`, show the "waiting for verification" page (documents upload), not the dashboard.

## 1. Booking & Ticketing · Ngwese Fidel

| Method | Path | Who | Purpose | Screen | Status |
|---|---|---|---|---|---|
| GET | `/booking/trips/search?from=&to=&date=&sort=earliest\|cheapest\|rating` | public | `TripSearchResult[]`: trips of verified agencies, still to leave, on an ACTIVE bus (cities case-insensitive, one Cameroon day). Seats left count pending, paid and boarded tickets. Tags CHEAPEST, BEST_RATED, FASTEST (one each). No phone or email | Customer · Search results | ✅ |
| GET | `/booking/trips/:id/seats` | public | `SeatMap`: rows of 4 (2 + aisle + 2), first 2 rows +500 FCFA, taken = pending, paid or boarded. 404 when the trip is not on sale | Customer · Choose a seat | ✅ |
| POST | `/booking/tickets` | CUSTOMER (Mobile Money), COUNTER_AGENT / BRANCH_MANAGER (cash or Mobile Money, departures of their branch) | `{ tripId, seatNumber, passengerName, passengerIdNumber?, paymentMethod, payerPhone? }` → `Ticket`. **One seat, one ticket**: the trip is locked while a seat is sold, unique `(tripId, seatNumber)` is the last guard (409 "seat taken"). Mobile Money: RESERVED until the phone approves, then PAID; failed / expired: CANCELLED and the seat is free again. Cash: PAID at once, counted in the seller's cash (`takenBy`). Price +500 in the first 2 rows; +150 booking fee for app tickets | Customer · Pay | ✅ |
| GET | `/booking/tickets/:id` | the passenger, or staff of the agency | `Ticket`; a ticket waiting for Mobile Money is checked with Notch Pay first (the Pay screen asks until PAID) | Customer · Pay, E-ticket | ✅ |
| GET | `/booking/tickets/mine` | CUSTOMER | `Ticket[]`: upcoming first (soonest on top), then past ones | Customer · Home, My trips, E-ticket | ✅ |
| POST | `/booking/tickets/:id/cancel` | CUSTOMER, COUNTER_AGENT, BRANCH_MANAGER | Cancel before departure; refund paid tickets and release the seat | E-ticket | ✅ |
| POST | `/booking/reviews` | CUSTOMER | `{ tripId, overall, onTime?, comfort?, parcels?, staff?, comment? }`; rate an arrived trip once | after trip | ✅ |
| POST | `/booking/tickets/:code/board` | DRIVER, COUNTER_AGENT | `{ tripId }`; scan/confirm ticket at boarding | Staff · Driver Today | ✅ |
| GET | `/booking/tickets/:id/pdf` | CUSTOMER, counter staff | Paid/boarded ticket as a PDF | E-ticket | ✅ |
| GET/POST | `/booking/routes` | GET: BRANCH_MANAGER, COUNTER_AGENT, FLEET_MANAGER · POST: BRANCH_MANAGER | `RouteRow[]` · `{ originCity, destinationCity, durationMinutes, basePrice }` → `RouteRow`. One route per city pair (409) | Web · Trips & booking, Schedule | ✅ |
| GET/POST | `/booking/trips` | GET: BRANCH_MANAGER, COUNTER_AGENT, FLEET_MANAGER · POST: BRANCH_MANAGER | `?date=&status=` → `Paginated<TripRow>` (one Cameroon day). POST `{ routeId, busId, driverId?, departureAt, price?, originBranchId?, destinationBranchId? }` → `TripRow`. **Refuses** a bus not ACTIVE (409), a driver with no licence or one that ends before arrival (400), a bus or driver already on a trip at that time (409, under a lock), branches not in the route's cities. A branch manager schedules from their own branch | Web · Schedule, Dashboard departures | ✅ |
| PATCH | `/booking/trips/:id/status` | BRANCH_MANAGER (departure branch), DRIVER (own trip) | `{ status: BOARDING \| DEPARTED \| ARRIVED }` → `DriverTrip`. Forward only (409); a bus in maintenance cannot leave | Driver Today "Start trip" | ✅ |
| GET | `/booking/trips/driver` | DRIVER | `DriverTrip[]`: my trips from a week ago to two weeks ahead, passengers (boarded / sold) and parcels (loaded / could be loaded) | Staff · Driver Today, My trips | ✅ |
| GET | `/booking/schedule?week=YYYY-MM-DD` | BRANCH_MANAGER, FLEET_MANAGER | `ScheduleWeek`: the week's departures of the manager's branch (owner and fleet manager: every branch) per route, and "Needs attention" (bus in maintenance, no driver, licence ends within a month of the trip, service due before arrival) | Web · Schedule | ✅ |

Booking rules: only an **ACTIVE** bus is put on a trip or sold; a driver whose licence ends before arrival is never scheduled; a seat is never sold twice (unique `(tripId, seatNumber)` in a transaction); cash tickets pass `takenBy`, Mobile Money goes through `payments.create` like parcels.

## 2. Fleet & Maintenance · Ngwese Fidel

| Method | Path | Who | Purpose | Screen | Status |
|---|---|---|---|---|---|
| GET | `/fleet/buses?status=&q=&page=&limit=` | FLEET_MANAGER, BRANCH_MANAGER | `Paginated<BusRow>`: next service first. `q` = part of the plate | Web · Fleet, Dashboard "Bus needing attention" | ✅ |
| GET | `/fleet/stats` | FLEET_MANAGER, BRANCH_MANAGER | `FleetStats`: buses per status, trips blocked, services due this week / overdue, fuel this month (FCFA, average L / 100 km) | Web · Fleet counters and tabs | ✅ |
| GET | `/fleet/buses/:id` | FLEET_MANAGER, BRANCH_MANAGER | `BusDetail`: the bus, its open maintenance, trips blocked, spent this year (Finance expenses), last 8 fuel fills, last 10 maintenance records | Web · Fleet, panel of the selected bus | ✅ |
| POST | `/fleet/buses` | FLEET_MANAGER | `{ plateNumber, model, capacity, busClass?, odometerKm?, nextServiceDue? }` → `BusRow`. Plate unique in the whole system (409) | Web · Fleet | ✅ |
| PATCH | `/fleet/buses/:id` | FLEET_MANAGER | Any of `{ model, capacity, busClass, status: ACTIVE \| OUT_OF_SERVICE, odometerKm, nextServiceDue }` → `BusRow`. Odometer never goes down (400). Out of service refused while trips are waiting (409). IN_MAINTENANCE only through maintenance | Web · Fleet | ✅ |
| GET | `/fleet/buses/:id/maintenance` | FLEET_MANAGER | `MaintenanceRecord[]`, newest first | Web · Fleet | ✅ |
| POST | `/fleet/maintenance` | FLEET_MANAGER | `{ busId, type: SCHEDULED_SERVICE \| REPAIR \| INSPECTION, description, cost? }` → `MaintenanceRecord`. Bus IN_MAINTENANCE → its future trips stop selling (`tripsBlocked`); cost → Finance expense. One open record per bus (409) | Dashboard "Bus needing attention" | ✅ |
| POST | `/fleet/maintenance/:id/complete` | FLEET_MANAGER | `{ odometerKm?, nextServiceDue? }` → `MaintenanceRecord`. Bus back to ACTIVE | Web · Fleet | ✅ |
| POST | `/fleet/fuel` | FLEET_MANAGER, DRIVER | `{ busId, liters, cost, odometerKm }` → `FuelLogRow` (`byDriver`: filled by a driver). Cost → Finance expense. A driver only for the bus of their trip | Driver Today | ✅ |
| POST | `/fleet/breakdowns` | DRIVER | `{ tripId, description, lat?, lng? }` → `MaintenanceRecord` (BREAKDOWN). Own trip only; bus IN_MAINTENANCE at once | Driver Today "Breakdown" | ✅ |
| POST | `/fleet/trips/:tripId/location` | DRIVER | `{ lat, lng }` every 30 s → `LocationSaved`. Own trip, BOARDING or DEPARTED only (409) | Driver "Start trip · share location" | ✅ |
| GET | `/fleet/live` | BRANCH_MANAGER, FLEET_MANAGER | `LiveMap`: buses BOARDING / DEPARTED with their last position, passengers / seats, parcels on board, `late`; couriers out for delivery with their last handover GPS, branch, delivered / refused today, cash to remit | Web · Live tracking, Dashboard map | ✅ |
| GET | `/fleet/live/couriers/:id` | BRANCH_MANAGER, FLEET_MANAGER | `CourierRoute`: the courier's stops today (delivered, refused with the reason, still to deliver) and phone for "Call". A courier of this agency only (404) | Web · Live tracking, courier panel | ✅ |

Costs (maintenance, fuel) are recorded with `finance.recordExpense(tx, ...)` in the same transaction: until Finance builds it, a maintenance with a cost and a fuel fill answer 501.
**Booking:** do not sell seats or schedule trips on a bus whose `status` is not `ACTIVE`.

## 3. Parcel & Courier · Lead (answers the lecturer's questions)

`:id` = the parcel id **or the tracking code** (what the QR label contains), so the staff app can scan and call directly.
Every action below answers the full `ParcelDetail` (contracts), so the screen refreshes from the answer.

| Method | Path | Who | Body / purpose | Returns | Screen | Status |
|---|---|---|---|---|---|---|
| POST | `/parcels` | COUNTER_AGENT, BRANCH_MANAGER | sender/receiver (name, phone, email optional), `destinationBranchId`, contents, value, **`weightKg`, `sealNumber`, `photoUrls`** (1 to 6), `homeDelivery` + `deliveryAddress`, `insured`, `codAmount`, `paymentMethod` | `201 ParcelRegistered` = parcel + **`deliveryCode` (shown once)** | Web · Register a parcel → print label + receipt | ✅ |
| PATCH | `/parcels/:id` | COUNTER_AGENT, BRANCH_MANAGER | Edit sender, receiver, destination, contents, value, weight, seal, photos or delivery fields; only before loading | `ParcelDetail` | Web · Parcel detail | ✅ |
| POST | `/parcels/:id/cancel` | COUNTER_AGENT, BRANCH_MANAGER | Cancel before loading; refund the fee payment and return the parcel | `ParcelDetail` | Web · Parcel detail | ✅ |
| GET | `/parcels/:id/receipt/pdf` | COUNTER_AGENT, BRANCH_MANAGER | Server-generated parcel receipt PDF | application/pdf | Web · Register / Parcel detail | ✅ |
| GET | `/parcels/track/:code` | public | Status + timeline, **no personal data** | `ParcelTracking` | Customer · Track parcel | ✅ |
| GET | `/parcels` | COUNTER_AGENT, BRANCH_MANAGER | `?status=&q=&page=&limit=` (q = tracking code or phone). Parcels leaving from or arriving at my branch; owner sees all | `Paginated<ParcelListItem>` | Web · Parcels | ✅ |
| GET | `/parcels/stats` | COUNTER_AGENT, BRANCH_MANAGER, owner | Counts by status, last 7 days (registered, fees paid), alerts (on hold, claims, late deliveries) | `ParcelStats` | Web · Agency dashboard | ✅ |
| GET | `/parcels/mine` | DRIVER, COURIER, agents | Parcels I hold right now | `ParcelListItem[]` | Staff app home | ✅ |
| GET | `/parcels/:id` | COUNTER_AGENT, BRANCH_MANAGER; DRIVER / COURIER only for a parcel they hold | Chain of custody, security checks, payments, escrow, claims | `ParcelDetail` | Web · Parcel detail, Courier · Delivery | ✅ |
| POST | `/parcels/:id/scan` | COUNTER_AGENT, DRIVER, BRANCH_MANAGER | `{type: LOADED, tripId}` · `{type: DEPARTED}` · `{type: ARRIVED, weightKg}` · `{type: HANDED_TO_COURIER, courierId}` | `ParcelDetail` | Staff scan, Web | ✅ |
| POST | `/parcels/:id/cod-payment` | COURIER, COUNTER_AGENT | `{method, payerPhone?}`: receiver pays the cash on delivery (cash, or MoMo/OM prompt on their phone); money **held** in escrow once paid | `ParcelDetail` | Courier delivery, counter | ✅ |
| POST | `/parcels/:id/fee-payment` | COUNTER_AGENT, BRANCH_MANAGER | `{method, payerPhone?}`: the fee payment failed (refused, no answer…), take it again | `ParcelDetail` | Web · Parcel detail | ✅ |
| POST | `/parcels/:id/deliver` | COURIER, COUNTER_AGENT | `otp` (4 digits). Courier also `photoUrl, lat, lng` | `ParcelDetail` (DELIVERED, escrow released) | Courier delivery, counter pickup | ✅ |
| POST | `/parcels/:id/refuse` | COURIER, COUNTER_AGENT | `reason` | `ParcelDetail` (REFUSED, claim, COD refunded) | Courier delivery, counter | ✅ |
| POST | `/parcels/:id/release-hold` | BRANCH_MANAGER (destination) | `note`: after checking a parcel ON_HOLD | `ParcelHoldReleased` = parcel + **new `deliveryCode`** | Web · Parcel detail | ✅ |

**The journey and its rules** (the server refuses anything out of order with a clear message)

```
REGISTERED ──LOADED──▶ LOADED ──DEPARTED──▶ IN_TRANSIT ──ARRIVED──▶ ARRIVED ──HANDED_TO_COURIER──▶ OUT_FOR_DELIVERY
 (origin agent)        (trip of the same    (driver of     (destination agent,      │                (courier = holder)
                        route, holder =      the trip)      re-weighs)             │                       │
                        the driver)                          │ > 0.1 kg difference  ▼ pickup at counter     ▼
                                                             └──▶ ON_HOLD       DELIVERED / REFUSED   DELIVERED / REFUSED
```

| Rule | Detail |
|---|---|
| Delivery code | 4 digits, made at registration, returned **once** in the register answer: print it on the **sender's receipt**, never on the label. Emailed to the sender/receiver if an email was given. Hash only on the server, valid 30 days, works once |
| 5 wrong codes | parcel ON_HOLD; only the destination branch manager can release it, which makes a **new** code |
| Custody | `currentHolder` is always one person: agent → driver (on LOADED) → destination agent (on ARRIVED) → courier. Only the courier holding it can deliver |
| Branch | origin agents load, destination agents receive and hand over. Owner can do everything |
| Seal | unique per agency (409 if reused). At least one photo |
| Cash on delivery | receiver pays first (`cod-payment`) → escrow HELD → RELEASED to the sender with the right code, REFUNDED if refused. TransitPro keeps no fee on this money |
| Price (provisional, `parcels.pricing.ts`) | 1000 + 250 per started kg + 1000 home delivery; insurance 2% of the declared value (min 500). TransitPro keeps `Agency.commissionRate` % (10%) as `platformFee` |
| Payment | `paymentMethod` CASH = paid at once. MTN_MOMO / ORANGE_MONEY = a prompt on `payerPhone` (default: sender's phone), PENDING until approved (see Payments). **A parcel cannot be LOADED before its fee is SUCCEEDED** |

Test accounts: `agent@etoile.test` (Douala, origin), `driver@etoile.test`, `mvan.agent@etoile.test` and `mvan.manager@etoile.test` (Yaoundé, destination), `courier@etoile.test`. Password `Password123`. A trip Douala → Yaoundé must exist to load a parcel (Booking module).

## 4. Human Resources · Joy

| Method | Path | Who | Purpose | Screen | Status |
|---|---|---|---|---|---|
| GET | `/hr/employees` | HR_OFFICER, BRANCH_MANAGER (+ owner) | Staff list (`role`, `q`, `page`); a branch manager sees their branch | Web · Staff | ✅ |
| PATCH | `/hr/employees/:id` | HR_OFFICER | `{ branchId?, licenceExpiresAt?, salary?, active? }` | `EmployeeRow` | Web · Staff | ✅ |
| POST | `/hr/invites` | HR_OFFICER (+ owner) | `fullName, email, phone, role, branchId?` → emailed at once, or on approval while the agency is under review | Web · Staff "Invite" | ✅ |
| GET | `/hr/invites` | HR_OFFICER (+ owner) | Invites waiting (status WAITING_APPROVAL, SENT, EXPIRED) | Web · Staff "Invited" | ✅ |
| POST | `/hr/invites/:id/resend` · `/hr/invites/:id/cancel` | HR_OFFICER (+ owner) | New link / link stops working | Web · Staff | ✅ |
| GET | `/hr/invites/:token` | public | Agency, role, email of the invite | Web `/invite/:token`, Staff app · Invite | ✅ |
| POST | `/hr/invites/:token/accept` | public | `password` → creates User + Employee, sets cookie | Web and Staff app · "Set password" | ✅ |
| GET | `/hr/alerts/licences` | HR_OFFICER, BRANCH_MANAGER | Licences expiring in 30 days | Dashboard alert | 🧱 |
| POST | `/hr/payroll/run` | HR_OFFICER | `{ month? }`; monthly salaries → Finance salary expenses | `PayrollRunResult` | Web · Staff | ✅ |

## Payments · Lead (cash, MTN Mobile Money, Orange Money)

Mobile Money goes through **Notch Pay**. While developing, only **test keys**: no real money moves.

| Method | Path | Who | Purpose | Returns | Status |
|---|---|---|---|---|---|
| GET | `/payments/:id` | the payer, staff of the agency, PLATFORM_ADMIN | Status of one payment. If still PENDING, the server asks Notch Pay first. **Poll every 3 s** while the payer approves | `PaymentView` | ✅ |
| POST | `/payments/webhooks/notchpay` | Notch Pay only | Signed with our hash key (`x-notch-signature`, HMAC-SHA256 of the raw body). Unsigned or wrong = 401 | `{ received, known }` | ✅ |

**How a Mobile Money payment works**

```
App / counter ──▶ our server: create the ticket or parcel + Payment PENDING (one transaction)
                  our server ──▶ Notch Pay: "charge 3800 FCFA to +237670000000" → prompt on the payer's phone
App ──▶ GET /payments/:id every 3 s  ──▶  PENDING … SUCCEEDED  or  FAILED + failureReason
```

| `status` | `failureReason` | Show the user |
|---|---|---|
| `PENDING` | – | "Approve the payment on your phone" + countdown (15 min max) |
| `SUCCEEDED` | – | paid ✅ (ticket / parcel continues) |
| `FAILED` | `FAILED` | "Payment refused (not enough money or blocked). Try again or use another number" |
| `FAILED` | `EXPIRED` | "No answer in time" |
| `FAILED` | `CANCELED` | "You cancelled the payment" |
| `FAILED` | `PROVIDER_ERROR` | "Mobile Money is unavailable, try again later or pay cash" |
| `REFUNDED` | – | money given back (refused parcel) |

The server learns the result 3 ways, whichever comes first: the webhook, the app's polling, and a check it runs by itself every 5 s (so it works on a laptop that Notch Pay cannot reach). In all cases the result is **read from Notch Pay's API**, never from the message, so a fake "payment complete" cannot get in.

**Test numbers** (sandbox): `670000000` / `690000000` success · `…0002` refused · `…0003` no answer (EXPIRED) · `…0004` cancelled by the payer · (`…0001` "insufficient funds" completes in the sandbox: use `…0002` for failures). 67… = MTN, 69… = Orange.

## Payouts · Lead (money going OUT: Notch Pay transfers)

Customers' Mobile Money arrives on TransitPro's Notch Pay account. TransitPro sends each agency its part, and sends cash-on-delivery money to parcel senders.

**What TransitPro owes an agency** (`AgencyBalance`): Mobile Money sales (tickets + parcel fees) minus our 10 % commission, minus our 10 % on CASH sales (the agency kept that cash), minus payouts already sent or on their way. Below `PAYOUT_MINIMUM` (5,000 FCFA by default, `.env`) no payout is sent.

| Method | Path | Who | Purpose | Returns | Status |
|---|---|---|---|---|---|
| GET | `/payouts/mine` | AGENCY_OWNER, ACCOUNTANT | Balance, payout account, last payouts, `withdrawableAt` during the 24 h hold | `AgencyPayouts` | ✅ |
| POST | `/payouts/mine/withdraw` | AGENCY_OWNER | `{ amount? }` (default: everything). From the minimum, not during the 24 h hold | `201 PayoutView` | ✅ |
| GET | `/payouts/admin/agencies` | PLATFORM_ADMIN | Every verified agency with its balance, biggest first | `AdminPayoutAgencyRow[]` | ✅ |
| GET | `/payouts/admin/revenue` | PLATFORM_ADMIN | TransitPro's money: totals by source, 30 days, top agencies, latest earnings, wallet (what is really ours), withdrawals | `PlatformRevenue` | ✅ |
| POST | `/payouts/admin/withdraw` | **master admin only** (`User.isMasterAdmin`) | `{ amount? }` → transfer to TransitPro's account (`TRANSITPRO_PAYOUT_NAME/_PHONE/_CHANNEL` in `.env`, not editable from the web) | `201 PayoutView` | ✅ |
| POST | `/payouts/admin/agencies/:id` | PLATFORM_ADMIN | "Pay agency" `{ amount? }` | `201 PayoutView` | ✅ |
| GET | `/payouts/admin/history?kind=&status=&page=` | PLATFORM_ADMIN | Every transfer (agency payouts, cash on delivery to senders) | `Paginated<PayoutView>` | ✅ |

Payout life: `PENDING` → `PROCESSING` (transfer sent) → `SUCCEEDED` or `FAILED` (the money goes back to the balance). The agency row is locked while a payout is created, so two clicks never pay twice. The result is read from Notch Pay (5 s sweep or webhook `transfer.complete` / `transfer.failed`). **Cash on delivery** paid by Mobile Money is sent to the sender's number automatically when the receiver confirms with the code; paid in cash, the sender collects it at the counter.

Measured on the sandbox (the public docs are wrong on two points): `POST /beneficiaries { name, phone, account_number, channel, country: "CM", currency: "XAF", type: "mobile_money" }`, then `POST /transfers { amount, currency, reference, recipient: <beneficiary id>, channel }`, both with the private key in `X-Grant`. Test numbers: `670000000` completes, `670000002` fails.

**For module owners** (`payments.service.ts`): `payments.create(tx, {...})` inside your transaction (cash is settled there and then), `payments.start(id, description, payerName)` after the commit (sends the prompt), and `payments.onSettled('TICKET', handler)` to react to the result (mark the ticket PAID, or free the seat). Booking (Joy) plugs in this way.

## Live updates · Lead

`GET /api/events` (logged in) keeps a Server-Sent Events connection open. The server pushes `event: <type>` + JSON:
`agency.registered`, `agency.documents`, `agency.status`, `parcel.changed`, `payment.settled`, `payout.changed`.
Each message goes only to who may know it (TransitPro team / that agency's staff / that payer) and holds ids and names only:
the page re-reads the details through the normal API. Own limit (60 connections / 15 min / IP), other websites refused (403),
max 5 per user, the account is re-checked every 30 s. Web: `web/src/lib/realtime.ts`. Mobile apps can poll instead.

## 5. Finance & Reporting · Ngwese Fidel

Periods are in Cameroon time (UTC+1): `today`, `week` (from Monday), `month`. Revenue = tickets + parcel fees paid; cash on delivery belongs to the sender.

| Method | Path | Who | Purpose | Screen | Status |
|---|---|---|---|---|---|
| GET | `/finance/summary?period=today\|week\|month` | ACCOUNTANT, BRANCH_MANAGER | `FinanceSummary`: revenue (tickets / parcels), change vs the period before, expenses per category, margin, TransitPro fees, cash still to hand in | Web · Finance cards, Dashboard KPI cards | ✅ |
| GET | `/finance/revenue?period=` or `?from=&to=`, `&groupBy=day\|route\|bus` | ACCOUNTANT, BRANCH_MANAGER | `RevenueReport`: revenue and costs per day, route or bus. A bus's fuel and repairs are shared between its routes by trips driven | Web · Finance chart and "By route", Reports | ✅ |
| GET | `/finance/payments?status=&method=&purpose=&page=&limit=` | ACCOUNTANT, BRANCH_MANAGER | `Paginated<PaymentRow>`, newest first. Phone numbers hidden (`677 •• •• 90`), cash shows its counter | Web · Finance "Latest payments" | ✅ |
| GET | `/finance/expenses?period=&category=&page=&limit=` | ACCOUNTANT, BRANCH_MANAGER | `ExpenseList`: expenses with their source (Fleet, HR, Finance) and the total per category | Web · Finance "Expenses" | ✅ |
| POST | `/finance/expenses` | ACCOUNTANT, BRANCH_MANAGER | `{ amount, description, incurredAt? }` → `ExpenseRow` (category OTHER: office, road toll...). Fuel and repairs come from Fleet, salaries from HR | Web · Finance "Record expense" | ✅ |
| GET | `/finance/remittances?day=YYYY-MM-DD` | ACCOUNTANT, BRANCH_MANAGER (+ COURIER, COUNTER_AGENT, DRIVER: their own) | `RemittanceDay`: cash each person must hand in that day (tickets / parcel fees / cash on delivery), and older days still OPEN | Web · Finance "Cash to hand in today" | ✅ |
| GET | `/finance/remittances/mine` | COURIER, COUNTER_AGENT, DRIVER, BRANCH_MANAGER | `MyCash`: cash in hand, what was collected, days handed in | Courier "Cash to remit" | ✅ |
| POST | `/finance/remittances/:id/close` | BRANCH_MANAGER **only** (the owner is refused too), of that branch | `{ amountCounted, note? }` → `RemittanceRow`. SETTLED when the count covers the amount due, SHORT otherwise (note required). A closed day never changes (409); cash taken later opens a new day | Web · Finance "Close the day" | ✅ |

| GET | `/finance/reports/:kind?month=YYYY-MM&branchId=&download=1` | ACCOUNTANT, BRANCH_MANAGER, FLEET_MANAGER | A **PDF made on the server** (PDFKit) for one month: `monthly` (revenue, fuel + repairs, TransitPro fees, cash short, routes, parcels, cash handed in), `cash`, `buses`, `parcels` (with claims), `staff`. A branch filters the cash, parcels and staff. Shown in the browser, or saved with `download=1` | Web · Reports | ✅ |

How cash is counted: `payments.create(tx, { ..., takenBy: { employeeId, branchId } })` adds every cash payment to the seller's day (`finance.recordCashTaken`, one `CashEntry` per amount). Cash on delivery given back on a refusal is taken off (`refundEscrowForParcel(tx, parcelId, returnedBy)`).

Service functions other modules call (`finance.service.ts`): `holdInEscrow`, `releaseEscrowForParcel`, `refundEscrowForParcel` (built by the Lead), `recordExpense`, `recordCashTaken`. Taking money is in **Payments** above.
