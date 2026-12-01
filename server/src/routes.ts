import type { Router } from 'express';
import { authRouter } from './modules/auth/auth.routes';
import { agenciesRouter } from './modules/agencies/agencies.routes';
import { bookingRouter } from './modules/booking/booking.routes';
import { fleetRouter } from './modules/fleet/fleet.routes';
import { parcelsRouter } from './modules/parcels/parcels.routes';
import { hrRouter } from './modules/hr/hr.routes';
import { financeRouter } from './modules/finance/finance.routes';
import { paymentsRouter } from './modules/payments/payments.routes';
import { uploadsRouter } from './modules/uploads/uploads.routes';
import { payoutsRouter } from './modules/payouts/payouts.routes';
import { auditRouter } from './modules/audit/audit.routes';

// One router per module. Add new modules here: app.ts mounts them, openapi.ts documents them.
export const MODULES: { path: string; router: Router; tag: string }[] = [
  { path: '/auth', router: authRouter, tag: 'Auth' },
  { path: '/agencies', router: agenciesRouter, tag: 'Agencies (tenants)' },
  { path: '/booking', router: bookingRouter, tag: 'Booking' },
  { path: '/fleet', router: fleetRouter, tag: 'Fleet' },
  { path: '/parcels', router: parcelsRouter, tag: 'Parcels' },
  { path: '/hr', router: hrRouter, tag: 'HR' },
  { path: '/finance', router: financeRouter, tag: 'Finance' },
  { path: '/payments', router: paymentsRouter, tag: 'Payments' },
  { path: '/uploads', router: uploadsRouter, tag: 'Uploads' },
  { path: '/payouts', router: payoutsRouter, tag: 'Payouts' },
  { path: '/audit', router: auditRouter, tag: 'Audit log' },
];
