import { z } from 'zod';
import { emailSchema, passwordSchema, phoneSchema } from '../auth/auth.schemas';

// Roles an agency can invite. The owner exists already; TransitPro team and customers never come from an invite.
export const STAFF_ROLES = ['BRANCH_MANAGER', 'COUNTER_AGENT', 'DRIVER', 'COURIER', 'FLEET_MANAGER', 'HR_OFFICER', 'ACCOUNTANT'] as const;

export const createInviteSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  email: emailSchema,
  phone: phoneSchema,
  role: z.enum(STAFF_ROLES),
  branchId: z.string().min(1).max(40).optional(),
});

export const acceptInviteSchema = z.object({ password: passwordSchema });

export const tokenParams = z.object({ token: z.string().regex(/^[a-f0-9]{48}$/, 'This invite link is not valid') });
export const idParams = z.object({ id: z.string().min(1).max(40) });

export const employeesQuery = z.object({
  role: z.enum(['AGENCY_OWNER', ...STAFF_ROLES]).optional(),
  branchId: z.string().max(40).optional(),
  q: z.string().trim().max(60).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export type CreateInviteInput = z.infer<typeof createInviteSchema>;
export type EmployeesQuery = z.infer<typeof employeesQuery>;
