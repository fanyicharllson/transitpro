import { useEffect, useState } from 'react';
import type { LiveBus, LiveCourier } from '@contracts/api-types';

// One entry of the live list: a bus on a trip, or a courier out for delivery
export type LiveItem = { kind: 'bus'; key: string; bus: LiveBus } | { kind: 'courier'; key: string; courier: LiveCourier };

export const busItem = (bus: LiveBus): LiveItem => ({ kind: 'bus', key: `bus:${bus.tripId}`, bus });
export const courierItem = (courier: LiveCourier): LiveItem => ({ kind: 'courier', key: `courier:${courier.employeeId}`, courier });

const tz = 'Africa/Douala';
export const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit' });

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

// A bus: share of the planned travel time already done (0 while boarding)
export function busProgress(b: LiveBus, now: number): number {
  if (b.status === 'BOARDING') return 0;
  const start = new Date(b.departureAt).getTime();
  const end = new Date(b.arrivalEta).getTime();
  return end > start ? clamp(((now - start) / (end - start)) * 100) : 0;
}

// A courier: share of today's stops done (delivered or refused)
export function courierStops(c: LiveCourier) {
  const done = c.delivered + c.refused;
  const total = done + c.parcelsOut;
  return { done, total, progress: total ? clamp((done / total) * 100) : 0 };
}

// "40 min late" / "1 h 10 late"
export function lateBy(b: LiveBus, now: number): string {
  const min = Math.max(1, Math.round((now - new Date(b.arrivalEta).getTime()) / 60_000));
  return min < 60 ? `${min} min late` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} late`;
}

export function position(item: LiveItem): [number, number] | null {
  const p = item.kind === 'bus' ? item.bus : item.courier;
  return p.lat !== null && p.lng !== null ? [p.lat, p.lng] : null;
}

export function matches(item: LiveItem, q: string): boolean {
  const text = item.kind === 'bus' ? [item.bus.busPlate, item.bus.driverName, item.bus.from, item.bus.to] : [item.courier.name, item.courier.branch];
  const needle = q.toLowerCase();
  return text.some((t) => t?.toLowerCase().includes(needle));
}

// Re-render every few seconds so "updated 12 s ago" and the progress bars move
export function useNow(everyMs = 5000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(t);
  }, [everyMs]);
  return now;
}

// Leaflet draws on a canvas and needs real colours: read them from the theme tokens (light or dark)
export function token(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
