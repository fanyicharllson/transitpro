# TransitPro: Software Requirements Specification

Follows the structure of ISO/IEC/IEEE 29148. Course SE4121, Large System Environment.
Status of each requirement: **Done** (in the code and tested) · **Partial** · **To do**.

## 1. Introduction

### 1.1 Purpose
This document says what TransitPro must do and how well. It is the reference for the UML diagrams, the code, the tests and the validation with real users.

### 1.2 Scope
TransitPro is a multi-tenant web and mobile platform for intercity bus agencies in Cameroon. Three business modules share one platform (users, roles, agencies, notifications, payments):

1. **Booking (BOK):** routes, trips, seats, tickets.
2. **Parcels (PAR):** registration, chain of custody, delivery with a code, claims.
3. **Finance (FIN):** Mobile Money payments, escrow, commissions, payouts, expenses, reports.

Supporting records needed by these modules (buses, drivers) are kept simple. Payroll, fuel analysis and accounting export are out of scope.

### 1.3 Stakeholders

| Stakeholder | What they need |
|---|---|
| Passenger, sender, receiver (customer) | Book without queueing, know where the parcel is, receive it intact |
| Counter agent | Sell and register quickly |
| Driver, courier | Know what they carry, prove what they hand over |
| Branch manager | See problems early, check the cash |
| Accountant | Know what was sold, owed and paid |
| Agency owner | Control the whole agency, receive the money |
| TransitPro team (platform admin) | Verify agencies, earn the commission, keep the platform safe |
| Lecturer | A specified, tested and deployed large system |

### 1.4 Actors
Customer, Counter agent, Driver, Courier, Branch manager, Fleet manager, HR officer, Accountant, Agency owner, Platform admin (with one master admin). External systems: Notch Pay (MTN MoMo, Orange Money), the email provider, Cloudinary.

### 1.5 Assumptions
- Branches have an internet connection; staff have an Android phone or a computer.
- Customers have an MTN or Orange Mobile Money number.
- Agencies accept to be verified with their legal documents (RCCM, NIU, licence, owner's CNI).

### 1.6 Constraints
- Payments run on Notch Pay's **sandbox** for the course: no real money.
- TypeScript everywhere; one PostgreSQL database; one API used by the web and the mobile apps.
- Personal data: legal documents are private, sessions are httpOnly cookies, no password is ever readable.
- The team works with free or low-cost cloud services.

### 1.7 Definitions
**Tenant:** one client agency. **COD:** cash on delivery. **Escrow:** money held by TransitPro until the delivery code is confirmed. **Chain of custody:** the list of people who held a parcel.

## 2. Functional requirements

### 2.1 Platform: accounts (AUT)

| ID | The system shall... | Status |
|---|---|---|
| FR-AUT-01 | let a customer create an account with email, phone and password | Done |
| FR-AUT-02 | log a user in and open a 7-day session in an httpOnly cookie | Done |
| FR-AUT-03 | let a user log in with Google | Done |
| FR-AUT-04 | reset a forgotten password with a 6-digit code sent by email, valid 10 minutes, 5 tries | Done |
| FR-AUT-05 | let a user change the password, which ends all other sessions | Done |
| FR-AUT-06 | give each user one of ten roles and refuse every action outside the role | Done |
| FR-AUT-07 | block a disabled account or a deactivated employee on the next request | Done |
| FR-AUT-08 | record sensitive actions in an append-only audit log (who, what, when, from where) | Done |
| FR-AUT-09 | show the audit log to the platform team, and to an owner for their own agency | Done |

### 2.2 Platform: agencies (AGY)

| ID | The system shall... | Status |
|---|---|---|
| FR-AGY-01 | let an owner register an agency, which stays PENDING until verified | Done |
| FR-AGY-02 | let the owner upload five legal documents, visible only to the owner and the platform team | Done |
| FR-AGY-03 | let the platform team approve or reject an agency with a reason, and email the decision | Done |
| FR-AGY-04 | let a rejected agency correct its documents and ask for a new check | Done |
| FR-AGY-05 | let the platform team add a client agency directly, with its owner and first branch | Done |
| FR-AGY-06 | let the platform team suspend and reactivate an agency, with effect on the next request | Done |
| FR-AGY-07 | let the owner add branches | Done |
| FR-AGY-08 | let the owner of an unverified agency prepare it (documents, branches, payout account) without selling anything | Done |
| FR-AGY-09 | sell an optional yearly Verified badge, paid by Mobile Money | Done |
| FR-AGY-10 | let customers list verified agencies and open a profile with ratings | To do |
| FR-AGY-11 | let an agency invite its staff by email with a role and a branch | To do |

### 2.3 Booking (BOK)

| ID | The system shall... | Status |
|---|---|---|
| FR-BOK-01 | let an agency create, list, change and close its routes | To do |
| FR-BOK-02 | let an agency schedule a trip with a bus and a driver | To do |
| FR-BOK-03 | refuse a trip with a bus in maintenance or a driver whose licence has expired | To do |
| FR-BOK-04 | let anyone search trips by cities and date, across agencies | To do |
| FR-BOK-05 | show the seat map of a trip | To do |
| FR-BOK-06 | reserve a seat and never sell the same seat twice, even at the same second | To do |
| FR-BOK-07 | take the payment by MTN MoMo, Orange Money or cash and confirm the ticket when it succeeds | To do |
| FR-BOK-08 | free the seat when the payment fails or expires | To do |
| FR-BOK-09 | give the passenger a PDF ticket with a QR code | To do |
| FR-BOK-10 | let a passenger cancel a ticket before departure, following the refund rule | To do |
| FR-BOK-11 | check a ticket at boarding by scanning its QR code | To do |
| FR-BOK-12 | let a passenger rate a trip they took | To do |

### 2.4 Parcels (PAR)

| ID | The system shall... | Status |
|---|---|---|
| FR-PAR-01 | register a parcel with sender, receiver, contents, value, weight, photos and a unique seal number | Done |
| FR-PAR-02 | compute the fee from the weight, home delivery and insurance | Done |
| FR-PAR-03 | generate a tracking code with a QR label, and a 4-digit delivery code shown once | Done |
| FR-PAR-04 | refuse to load a parcel whose fee is not paid | Done |
| FR-PAR-05 | record every handover with the person, place and time, and never change it | Done |
| FR-PAR-06 | name one responsible holder at any time | Done |
| FR-PAR-07 | refuse a bus that does not go to the parcel's destination | Done |
| FR-PAR-08 | weigh the parcel on arrival and put it on hold above 0.1 kg of difference | Done |
| FR-PAR-09 | deliver only with the right code; at the door, also with a photo and the GPS position | Done |
| FR-PAR-10 | block the parcel after 5 wrong codes until the branch manager checks it | Done |
| FR-PAR-11 | let the receiver refuse the parcel, which opens a claim | Done |
| FR-PAR-12 | let anyone track a parcel by its code, without personal data | Done |
| FR-PAR-13 | list, filter and search parcels, limited to the user's branch | Done |
| FR-PAR-14 | show a dashboard with counters, the last 7 days and alerts (on hold, late, claims) | Done |
| FR-PAR-15 | let an agent correct or cancel a parcel that has not left yet | To do |
| FR-PAR-16 | produce a PDF receipt and label | Partial (browser printing) |

### 2.5 Finance (FIN)

| ID | The system shall... | Status |
|---|---|---|
| FR-FIN-01 | take payments by MTN MoMo and Orange Money through Notch Pay, or in cash | Done |
| FR-FIN-02 | settle each payment exactly once, from Notch Pay's own answer and never from the message received | Done |
| FR-FIN-03 | expire a payment that is not approved in time, and let staff take it again | Done |
| FR-FIN-04 | keep a commission on each sale (10 % by default) | Done |
| FR-FIN-05 | hold the cash on delivery in escrow and release it to the sender with the delivery code | Done |
| FR-FIN-06 | mark the cash on delivery refunded when the parcel is refused | Partial (the return transfer is not sent) |
| FR-FIN-07 | compute what TransitPro owes each agency | Done |
| FR-FIN-08 | let the owner withdraw above a minimum, 24 hours after a number change, and never twice the same money | Done |
| FR-FIN-09 | let the master admin, and nobody else, withdraw the platform's money | Done |
| FR-FIN-10 | show the platform's revenue per source, agency and day | Done |
| FR-FIN-11 | record the agency's expenses by category | To do |
| FR-FIN-12 | compute the cash each employee must hand in, and let the branch manager close the day | To do |
| FR-FIN-13 | show the agency's finance dashboard and revenue per route and bus | To do |
| FR-FIN-14 | produce a PDF receipt and a PDF finance report | To do |

### 2.6 Notifications (NOT)

| ID | The system shall... | Status |
|---|---|---|
| FR-NOT-01 | email the welcome, codes, agency decisions, payouts and deliveries | Done |
| FR-NOT-02 | update open dashboards at once when something changes | Done |

## 3. Non-functional requirements

| ID | Requirement | Measurable target | How it is checked | Status |
|---|---|---|---|---|
| NFR-PERF-01 | Response time | 95 % of answers below 2 s with 200 concurrent users, below 1 % errors | `load/k6.js` (GitHub: Load test) | Script ready, not run yet |
| NFR-AVL-01 | Availability | 99.5 % per month (at most 3 h 36 min down) | Uptime monitor on `/api/v1/health/ready` | After deployment |
| NFR-VOL-01 | Data volume | 50 agencies, 200 000 tickets and 100 000 parcels a year; every list is paginated (max 100) | API tests; indexes | Partial |
| NFR-ISO-01 | Isolation between tenants | No request of one agency reads or changes another's data | `server/test/api/isolation.test.ts` | Done (application); database row-level security to do |
| NFR-SEC-01 | Passwords | bcrypt, cost 12; never logged or returned | Unit and API tests | Done |
| NFR-SEC-02 | Guessing | 10 log-ins per 15 min per address, and 10 failures per account | API test | Done |
| NFR-SEC-03 | Transport | HTTPS only, secure httpOnly cookies, origin check on writes | API test, after deployment | Done |
| NFR-SEC-04 | Traceability | Every sensitive action in an audit log that cannot be changed | API test, database trigger | Done |
| NFR-BAK-01 | Backups | Daily automatic backup, 7 days kept; RPO 24 h, RTO 4 h | Database provider, restore test | After deployment |
| NFR-USA-01 | Mobile-friendly | Dashboard usable from 360 px; customer and staff on an Android app | Browser tests, UAT | Partial |
| NFR-MNT-01 | Quality | Coverage of the business logic at least 70 %, no lint error | CI, refused below | Done |
| NFR-SCA-01 | Scalability | The API runs in several copies behind a load balancer | `docker compose --scale server=2`, in CI | Partial (live updates reach the users of the same copy only) |
| NFR-API-01 | API | Versioned, documented, one error format | `/api/v1/docs`, API test | Done |

## 4. Acceptance criteria (examples for the UAT)

- **Given** a registered parcel whose fee is paid by Mobile Money, **when** the payer approves on the phone, **then** the parcel page shows "Paid" without reloading and the parcel can be loaded.
- **Given** a parcel that weighs 1 kg less on arrival, **when** the agent records the weight, **then** the parcel is on hold and the branch manager sees an alert.
- **Given** an owner of agency A, **when** they open the address of a parcel of agency B, **then** they see "not found".
- **Given** an agency waiting for verification, **when** the team approves it, **then** the owner gets an email and the full dashboard opens by itself.

## 5. Tenant isolation: the choice and its reasons

One database, one schema, an `agencyId` on every business record. Compared with one schema per tenant: customers search trips **across** agencies (one query instead of fifty), migrations run once, and a new agency is one row, ready at once. The risk is a forgotten filter. It is reduced by: the agency always read from the session and never from the request (`agencyIdOf`), another agency's record answering 404, and an isolation test suite that runs on every change. **Next step:** PostgreSQL row-level security as a second barrier.
