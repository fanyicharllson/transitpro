import type { MaintenanceRecord } from '@contracts/api-types';
import type { IconName } from '../../components/ui/Icon';
import type { BusStatus } from './fleet.api';

// Small pieces shared by the Fleet page, the bus panel and the dialogs (design: "Web · Fleet").

export const STATUS: Record<BusStatus, { label: string; tone: 'green' | 'amber' | 'grey'; tile: string }> = {
  ACTIVE: { label: 'Active', tone: 'green', tile: 'bg-primary-tint text-primary-dark' },
  IN_MAINTENANCE: { label: 'In maintenance', tone: 'amber', tile: 'bg-warning-tint text-warning' },
  OUT_OF_SERVICE: { label: 'Out of service', tone: 'grey', tile: 'bg-chip text-muted' },
};

export const MAINTENANCE_TYPE: Record<MaintenanceRecord['type'], { label: string; icon: IconName; tile: string }> = {
  REPAIR: { label: 'Repair', icon: 'wrench', tile: 'bg-warning-tint text-warning' },
  BREAKDOWN: { label: 'Breakdown', icon: 'alert', tile: 'bg-danger-tint text-danger' },
  SCHEDULED_SERVICE: { label: 'Service', icon: 'clock', tile: 'bg-primary-tint text-primary-dark' },
  INSPECTION: { label: 'Inspection', icon: 'file', tile: 'bg-chip text-body' },
};

const tz = 'Africa/Douala';
const num = new Intl.NumberFormat('en-US');

export const km = (n: number) => `${num.format(n)} km`;
export const amount = (n: number) => num.format(n);
export const fuelUse = (v: number | null) => (v === null ? 'New' : `${v} L / 100`);

// "Thu 3 Dec"
export const shortDay = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' });
// "12 Oct"
export const dayMonth = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { timeZone: tz, day: 'numeric', month: 'short' });
// "Oct 6" (under the fuel bars)
export const monthDay = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: tz, month: 'short', day: 'numeric' });
// "08:40"
export const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
// "2026-12-03" for <input type="date">, and back to midnight UTC for the server
export const dateInput = (iso: string | null | undefined) => iso?.slice(0, 10) ?? '';
export const fromDateInput = (value: string) => (value ? `${value}T00:00:00.000Z` : null);

// Overdue (red) or due in the next 7 days (amber), as the server says with serviceDueSoon
export function serviceWarning(nextServiceDue: string | null, dueSoon: boolean): { label: string; tone: 'red' | 'amber' } | null {
  if (!nextServiceDue || !dueSoon) return null;
  return new Date(nextServiceDue) < new Date() ? { label: 'Overdue', tone: 'red' } : { label: 'Due soon', tone: 'amber' };
}

// The dialog frame moved to components/ui/FormDialog.tsx (Finance uses it too)
export { FormDialog as FleetDialog } from '../../components/ui/FormDialog';
