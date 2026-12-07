import type { ScheduleTrip } from '@contracts/api-types';

// Dates of the Schedule page. A day is a Douala day ("YYYY-MM-DD"): Cameroon is UTC+1 all year.
const tz = 'Africa/Douala';

export const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: tz });
const noonUtc = (day: string) => new Date(`${day}T12:00:00Z`);
export const addDays = (day: string, n: number) => new Date(noonUtc(day).getTime() + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((noonUtc(to).getTime() - noonUtc(from).getTime()) / 86_400_000);

// Monday of the week of `iso` (today by default)
export function mondayOf(iso = new Date().toISOString()): string {
  const day = dayOf(iso);
  const weekday = (noonUtc(day).getUTCDay() + 6) % 7; // Monday = 0
  return addDays(day, -weekday);
}

export const weekDays = (weekStart: string) => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));

// "Mon 7"
export const dayLabel = (day: string) => noonUtc(day).toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric' });
// "7 – 13 Dec" and "7 to 13 December"
export function weekLabel(weekStart: string, long = false) {
  const end = addDays(weekStart, 6);
  const month = noonUtc(end).toLocaleDateString('en-GB', { timeZone: 'UTC', month: long ? 'long' : 'short' });
  const d = (day: string) => noonUtc(day).getUTCDate();
  return long ? `${d(weekStart)} to ${d(end)} ${month}` : `${d(weekStart)} – ${d(end)} ${month}`;
}
// "06:00"
export const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
// "Thu 10 Dec"
export const longDay = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' });
// "4 h" / "3 h 30"
export const duration = (min: number) => (min % 60 ? `${Math.floor(min / 60)} h ${min % 60}` : `${min / 60} h`);

// How a trip card looks: the legend of the design
export type TripState = 'blocked' | 'full' | 'noDriver' | 'selling';
export function tripState(t: ScheduleTrip): TripState {
  if (t.bus.status !== 'ACTIVE') return 'blocked';
  if (t.seatsSold >= t.bus.capacity) return 'full';
  if (!t.driver) return 'noDriver';
  return 'selling';
}

export const STATE: Record<TripState, { card: string; bar: string; legend: string }> = {
  selling: { card: 'bg-primary-tint text-primary-dark', bar: 'bg-primary', legend: 'Selling' },
  full: { card: 'bg-success-tint text-success', bar: 'bg-success', legend: 'Full' },
  noDriver: { card: 'bg-warning-tint text-warning', bar: 'bg-warning', legend: 'No driver yet' },
  blocked: { card: 'bg-danger-tint text-danger', bar: 'bg-danger-solid', legend: 'Bus in maintenance: not on sale' },
};

export const sold = (t: ScheduleTrip) => Math.min(100, Math.round((t.seatsSold / t.bus.capacity) * 100));
