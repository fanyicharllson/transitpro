import { Router, type Request } from 'express';
import { z } from 'zod';
import { agencyIdOf, employeeIdOf, requireAuth, requireRole } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { audit } from '../../lib/audit';
import {
  breakdownSchema,
  busListQuery,
  completeMaintenanceSchema,
  createBusSchema,
  fuelSchema,
  idParam,
  locationSchema,
  openMaintenanceSchema,
  tripIdParam,
  updateBusSchema,
} from './fleet.schemas';
import * as fleet from './fleet.service';

// Server owner: Ngwese Fidel (Fleet & Maintenance). UML owner: Ngwese Fidel.
// Screens: staff app Driver Today (Breakdown button, Start trip = live location);
//          web Fleet page, dashboard "Bus needing attention", Live tracking map.
// Contract: docs/API.md, section "Fleet". Same style as modules/parcels: validate -> role -> service -> { data }.
// Rule that links modules: a bus IN_MAINTENANCE cannot be put on a trip (Booking checks this).
export const fleetRouter = Router();

fleetRouter.use(requireAuth);

const staff = (req: Request) => ({ agencyId: agencyIdOf(req), employeeId: employeeIdOf(req) });

// Branch managers read the list too: they pick a bus when they schedule a trip
fleetRouter.get('/buses', requireRole('FLEET_MANAGER', 'BRANCH_MANAGER'), validate({ query: busListQuery }), async (req, res) => {
  res.json({ data: await fleet.listBuses(req.query as unknown as z.infer<typeof busListQuery>, agencyIdOf(req)) });
});
// Fleet page: counters and tab numbers, and the panel of one bus (branch managers read them too)
fleetRouter.get('/stats', requireRole('FLEET_MANAGER', 'BRANCH_MANAGER'), async (req, res) => {
  res.json({ data: await fleet.stats(agencyIdOf(req)) });
});
fleetRouter.get('/buses/:id', requireRole('FLEET_MANAGER', 'BRANCH_MANAGER'), validate({ params: idParam }), async (req, res) => {
  res.json({ data: await fleet.busDetail(String(req.params.id), agencyIdOf(req)) });
});
fleetRouter.post('/buses', requireRole('FLEET_MANAGER'), validate({ body: createBusSchema }), audit('fleet.bus_add', (req) => req.body.plateNumber), async (req, res) => {
  res.status(201).json({ data: await fleet.createBus(req.body, agencyIdOf(req)) });
});
fleetRouter.patch('/buses/:id', requireRole('FLEET_MANAGER'), validate({ params: idParam, body: updateBusSchema }), audit('fleet.bus_update', (req) => req.body.status), async (req, res) => {
  res.json({ data: await fleet.updateBus(String(req.params.id), req.body, agencyIdOf(req)) });
});
fleetRouter.get('/buses/:id/maintenance', requireRole('FLEET_MANAGER'), validate({ params: idParam }), async (req, res) => {
  res.json({ data: await fleet.maintenanceHistory(String(req.params.id), agencyIdOf(req)) });
});
// Bus IN_MAINTENANCE -> its upcoming trips stop selling; cost -> Finance expense
fleetRouter.post('/maintenance', requireRole('FLEET_MANAGER'), validate({ body: openMaintenanceSchema }), audit('fleet.maintenance_open', (req) => req.body.type), async (req, res) => {
  res.status(201).json({ data: await fleet.openMaintenance(req.body, staff(req)) });
});
fleetRouter.post('/maintenance/:id/complete', requireRole('FLEET_MANAGER'), validate({ params: idParam, body: completeMaintenanceSchema }), audit('fleet.maintenance_complete'), async (req, res) => {
  res.json({ data: await fleet.completeMaintenance(String(req.params.id), req.body, agencyIdOf(req)) });
});
// Cost -> Finance expense. A driver only for the bus of their own trip (checked in the service).
fleetRouter.post('/fuel', requireRole('FLEET_MANAGER', 'DRIVER'), validate({ body: fuelSchema }), audit('fleet.fuel'), async (req, res) => {
  res.status(201).json({ data: await fleet.recordFuel(req.body, { ...staff(req), isDriver: req.user!.role === 'DRIVER' }) });
});

// Driver app
fleetRouter.post('/breakdowns', requireRole('DRIVER'), validate({ body: breakdownSchema }), audit('fleet.breakdown'), async (req, res) => {
  res.status(201).json({ data: await fleet.reportBreakdown(req.body, staff(req)) });
});
// Every 30 s while on a trip: no audit line (it would flood the log)
fleetRouter.post('/trips/:tripId/location', requireRole('DRIVER'), validate({ params: tripIdParam, body: locationSchema }), async (req, res) => {
  res.json({ data: await fleet.saveLocation(String(req.params.tripId), req.body, staff(req)) });
});

// Web live tracking
fleetRouter.get('/live', requireRole('BRANCH_MANAGER', 'FLEET_MANAGER'), async (req, res) => {
  res.json({ data: await fleet.live(agencyIdOf(req)) });
});
// The courier's stops today (panel of the live map). Courier of this agency only (404 otherwise).
fleetRouter.get('/live/couriers/:id', requireRole('BRANCH_MANAGER', 'FLEET_MANAGER'), validate({ params: idParam }), async (req, res) => {
  res.json({ data: await fleet.courierRoute(String(req.params.id), agencyIdOf(req)) });
});
