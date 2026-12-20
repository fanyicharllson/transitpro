import { z } from 'zod';
import { emailSchema, passwordSchema, phoneSchema } from '../auth/auth.schemas';

// Roles an agency can invite. The owner exists already; TransitPro team and customers never come from an invite.
export const STAFF_ROLES = ['BRANCH_MANAGER', 'COUNTER_AGENT', 'DRIVER', 'COURIER', 'FLEET_MANAGER', 'HR_OFFICER', 'ACCOUNTANT'] as const;

export const createInviteSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  email: emailSchema,
  phone: phoneSchema.optional(),
  role: z.enum(STAFF_ROLES),
  branchId: z.string().min(1).max(40).optional(),
});

// From a file (CSV, Excel, PDF read in the browser): each row is checked on its own, the bad ones are reported
export const BULK_MAX = 200;
export const bulkInviteSchema = z.object({ invites: z.array(z.record(z.unknown())).min(1).max(BULK_MAX) });

// The person may correct the name the agency typed (a bulk list often has emails only)
export const acceptInviteSchema = z.object({ password: passwordSchema, fullName: z.string().trim().min(2).max(100).optional() });

export const tokenParams = z.object({ token: z.string().regex(/^[a-f0-9]{48}$/, 'This invite link is not valid') });
export const idParams = z.object({ id: z.string().min(1).max(40) });

export const employeesQuery = z.object({
  role: z.enum(['AGENCY_OWNER', ...STAFF_ROLES]).optional(),
  branchId: z.string().max(40).optional(),
  q: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const updateEmployeeSchema = z.object({
  branchId: z.string().min(1).max(40).nullable().optional(),
  licenceExpiresAt: z.string().datetime({ offset: true }).nullable().optional(),
  salary: z.number().int().positive().max(100_000_000).nullable().optional(),
  active: z.boolean().optional(),
});

export const payrollRunSchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month like 2026-12').optional(),
});

export type CreateInviteInput = z.infer<typeof createInviteSchema>;
export type EmployeesQuery = z.infer<typeof employeesQuery>;
export type UpdateEmployeeInput = z.infer<typeof updateEmployeeSchema>;
