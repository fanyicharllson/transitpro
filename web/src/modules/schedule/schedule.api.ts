import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { ScheduleWeek } from '@contracts/api-types';
import { scheduleWeek as mockWeek } from '@contracts/mocks';
import { api } from '../../lib/api';
import { addDays, daysBetween } from './schedule-ui';

// Schedule (server: Booking, GET /booking/schedule?week=, proposed in contracts/api-types.d.ts).
// Booking is not merged yet: the page shows the design's example week, moved to the week asked.
// When Booking ships the endpoint, set USE_EXAMPLE_WEEK to false: nothing else changes.
export const USE_EXAMPLE_WEEK = true;

export function useScheduleWeek(weekStart: string) {
  return useQuery({
    queryKey: ['schedule', weekStart],
    queryFn: () => (USE_EXAMPLE_WEEK ? Promise.resolve(exampleWeek(weekStart)) : api.get<ScheduleWeek>('/booking/schedule', { week: weekStart })),
    placeholderData: keepPreviousData,
  });
}

// The example week with every date moved by whole days, so the week arrows work in the preview
function exampleWeek(weekStart: string): ScheduleWeek {
  const days = daysBetween(mockWeek.weekStart, weekStart);
  const move = (iso: string) => new Date(new Date(iso).getTime() + days * 86_400_000).toISOString();
  return {
    ...mockWeek,
    weekStart: addDays(mockWeek.weekStart, days),
    routes: mockWeek.routes.map((r) => ({ ...r, trips: r.trips.map((t) => ({ ...t, departureAt: move(t.departureAt), arrivalEta: move(t.arrivalEta) })) })),
  };
}
