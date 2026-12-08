import type { ExpenseCategory, FinancePeriod, PaymentRow } from '@contracts/api-types';
import type { IconName } from '../../components/ui/Icon';

const tz = 'Africa/Douala';
const num = new Intl.NumberFormat('en-US');

// 16900000 → "16.9M", 310500 → "310.5K", 6000 → "6,000"
export function short(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${+(n / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2)}M`;
  if (abs >= 10_000) return `${+(n / 1000).toFixed(1)}K`;
  return num.format(n);
}
export const amount = (n: number) => num.format(n);
export const signed = (n: number) => `${n > 0 ? '+' : ''}${n}%`;

export const PERIODS: { value: FinancePeriod; label: string; noun: string }[] = [
  { value: 'today', label: 'Today', noun: 'yesterday' },
  { value: 'week', label: 'This week', noun: 'last week' },
  { value: 'month', label: 'This month', noun: 'last month' },
];

// "Week of 7 to 13 December", "Monday 7 December", "December 2026"
export function periodTitle(period: FinancePeriod, from: string, to: string): string {
  const d = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleDateString('en-GB', { timeZone: tz, ...o });
  if (period === 'today') return d(from, { weekday: 'long', day: 'numeric', month: 'long' });
  if (period === 'month') return d(from, { month: 'long', year: 'numeric' });
  const last = new Date(new Date(to).getTime() - 1).toISOString();
  return `Week of ${d(from, { day: 'numeric' })} to ${d(last, { day: 'numeric', month: 'long' })}`;
}

export const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
export const shortDay = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' });

export const CATEGORY: Record<ExpenseCategory, { label: string; tab: string; icon: IconName; tile: string }> = {
  MAINTENANCE: { label: 'Repair', tab: 'Repairs', icon: 'wrench', tile: 'bg-warning-tint text-warning' },
  FUEL: { label: 'Fuel', tab: 'Fuel', icon: 'fuel', tile: 'bg-primary-tint text-primary-dark' },
  SALARY: { label: 'Salary', tab: 'Salaries', icon: 'users', tile: 'bg-violet-tint text-violet' },
  OTHER: { label: 'Other', tab: 'Other', icon: 'box', tile: 'bg-chip text-body' },
};

export const METHOD: Record<PaymentRow['method'], { badge: string; className: string }> = {
  MTN_MOMO: { badge: 'MTN', className: 'bg-mtn text-mtn-ink' },
  ORANGE_MONEY: { badge: 'OM', className: 'bg-orange-money text-white' },
  CASH: { badge: 'CFA', className: 'bg-success-tint text-success' },
};

export const PAYMENT_STATUS: Record<PaymentRow['status'], { label: string; tone: 'green' | 'red' | 'amber' | 'grey' }> = {
  SUCCEEDED: { label: 'Paid', tone: 'green' },
  FAILED: { label: 'Failed', tone: 'red' },
  PENDING: { label: 'Waiting', tone: 'amber' },
  REFUNDED: { label: 'Refunded', tone: 'grey' },
};
