import { z } from 'zod';

// Plates are stored in one shape ("CE 482 AB"), so the same bus cannot be added twice as "ce482ab " and "CE 482 AB".
const plateNumber = z
  .string()
  .trim()
  .min(4)
  .max(20)
  .transform((v) => v.toUpperCase().replace(/\s+/g, ' '))
  .refine((v) => /^[A-Z0-9][A-Z0-9 -]*[A-Z0-9]$/.test(v), 'Use letters, numbers, spaces or dashes');

const isoDate = z.string().datetime({ offset: true, message: 'Use an ISO date (2026-12-20T00:00:00.000Z)' });

// Web · Fleet: add a bus
export const createBusSchema = z.object({
  plateNumber,
  model: z.string().trim().min(2).max(60),
  capacity: z.number().int().min(10).max(90),
  busClass: z.enum(['CLASSIC', 'VIP']).default('CLASSIC'),
  odometerKm: z.number().int().nonnegative().max(5_000_000).default(0),
  nextServiceDue: isoDate.nullable().optional(),
});

// Web · Fleet: update a bus. IN_MAINTENANCE is not allowed here: only POST /fleet/maintenance puts a bus
// in maintenance, because that is what takes its future trips off sale and records the cost.
export const updateBusSchema = z
  .object({
    model: z.string().trim().min(2).max(60),
    capacity: z.number().int().min(10).max(90),
    busClass: z.enum(['CLASSIC', 'VIP']),
    status: z.enum(['ACTIVE', 'OUT_OF_SERVICE']),
    odometerKm: z.number().int().nonnegative().max(5_000_000),
    nextServiceDue: isoDate.nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Send at least one field to change');

export const busListQuery = z.object({
  status: z.enum(['ACTIVE', 'IN_MAINTENANCE', 'OUT_OF_SERVICE']).optional(),
  q: z.string().trim().max(20).optional(), // part of the plate number
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const idParam = z.object({ id: z.string().trim().min(1).max(40) });
export const tripIdParam = z.object({ tripId: z.string().trim().min(1).max(40) });

const money = z.number().int().nonnegative().max(50_000_000); // FCFA, never a float
const lat = z.number().min(-90).max(90);
const lng = z.number().min(-180).max(180);

// Web · Fleet: open a maintenance record. The bus goes IN_MAINTENANCE until the record is completed.
// A breakdown on the road is reported by the driver (POST /fleet/breakdowns), not here.
export const openMaintenanceSchema = z.object({
  busId: z.string().trim().min(1).max(40),
  type: z.enum(['SCHEDULED_SERVICE', 'REPAIR', 'INSPECTION']),
  description: z.string().trim().min(3).max(500),
  cost: money.default(0), // > 0: recorded in Finance as a MAINTENANCE expense
});

// Web · Fleet: the work is done, the bus can be put on trips again
export const completeMaintenanceSchema = z.object({
  odometerKm: z.number().int().nonnegative().max(5_000_000).optional(),
  nextServiceDue: isoDate.nullable().optional(),
});

// Fleet manager or driver: one full-tank fill. The cost goes to Finance as a FUEL expense.
export const fuelSchema = z.object({
  busId: z.string().trim().min(1).max(40),
  liters: z.number().positive().max(1000),
  cost: money.refine((v) => v > 0, 'The cost must be more than 0'),
  odometerKm: z.number().int().nonnegative().max(5_000_000),
});

// Staff app · Driver "Breakdown": on the road, for the trip they drive
export const breakdownSchema = z.object({
  tripId: z.string().trim().min(1).max(40),
  description: z.string().trim().min(3).max(500),
  lat: lat.optional(),
  lng: lng.optional(),
});

// Staff app · Driver "Start trip · share location": every 30 s
export const locationSchema = z.object({ lat, lng });

export type CreateBusInput = z.infer<typeof createBusSchema>;
export type UpdateBusInput = z.infer<typeof updateBusSchema>;
export type BusListQuery = z.infer<typeof busListQuery>;
export type OpenMaintenanceInput = z.infer<typeof openMaintenanceSchema>;
export type CompleteMaintenanceInput = z.infer<typeof completeMaintenanceSchema>;
export type FuelInput = z.infer<typeof fuelSchema>;
export type BreakdownInput = z.infer<typeof breakdownSchema>;
export type LocationInput = z.infer<typeof locationSchema>;
