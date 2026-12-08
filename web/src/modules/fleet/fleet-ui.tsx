import { useEffect, useRef, type FormEvent, type ReactNode } from 'react';
import type { MaintenanceRecord } from '@contracts/api-types';
import { Button } from '../../components/ui/Button';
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

// A native <dialog> opened with showModal(): focus stays inside, Escape closes it, screen readers announce it
export function FleetDialog({ title, submitLabel, pending, onSubmit, onClose, children }: Readonly<{
  title: string;
  submitLabel: string;
  pending: boolean;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}>) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal(); // React runs this twice in development: open it once
  }, []);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };
  return (
    <dialog
      ref={ref}
      aria-labelledby="fleet-dialog-title"
      onClose={onClose}
      className="tp-pop dark-pop m-auto w-full max-w-[520px] rounded-[22px] bg-surface p-0 text-ink shadow-[0_24px_60px_rgba(14,23,38,0.25)] backdrop:bg-ink/40"
    >
      <form onSubmit={submit} className="flex flex-col gap-4 p-6">
        <h2 id="fleet-dialog-title" className="text-[22px] font-extrabold tracking-[-0.4px] text-ink">
          {title}
        </h2>
        {children}
        <div className="flex justify-end gap-2.5">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={pending}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
