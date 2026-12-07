import type { ScheduleAlert, ScheduleRoute, ScheduleTrip, ScheduleWeek } from '@contracts/api-types';
import { PageHeader } from '../../app/AppLayout';
import { Button } from '../../components/ui/Button';
import { ErrorState, Panel, Skeleton } from '../../components/ui/Feedback';
import { Icon, type IconName } from '../../components/ui/Icon';
import { useUrlFilters } from '../../components/ui/ListTools';
import { fcfa } from '../../lib/format';
import { USE_EXAMPLE_WEEK, useScheduleWeek } from './schedule.api';
import { STATE, addDays, clock, dayLabel, dayOf, duration, longDay, mondayOf, sold, tripState, weekDays, weekLabel, type TripState } from './schedule-ui';

// Web · Schedule (design canvas, page "Web dashboard"): the week's departures of the branch, per route and day.
// Trips are Booking's (scheduled with POST /booking/trips): until Booking is merged the page shows an example week.
export function SchedulePage() {
  const { get, set } = useUrlFilters();
  const weekStart = get('week') ?? mondayOf();
  const week = useScheduleWeek(weekStart);
  const trips = week.data?.routes.flatMap((r) => r.trips.map((t) => ({ route: r, trip: t }))) ?? [];
  const selected = trips.find((x) => x.trip.id === get('trip')) ?? trips[0];
  const goTo = (start: string) => set({ week: start });

  return (
    <>
      <PageHeader
        title="Schedule"
        subtitle={week.data ? subtitle(week.data, trips.length) : `Week of ${weekLabel(weekStart, true)}`}
        actions={
          <>
            <WeekNav weekStart={weekStart} onChange={goTo} />
            <Button icon="plus" className="rounded-full" disabled={USE_EXAMPLE_WEEK} title={USE_EXAMPLE_WEEK ? 'Arrives with Booking' : undefined}>
              Schedule a trip
            </Button>
          </>
        }
      />
      {USE_EXAMPLE_WEEK && (
        <p className="rounded-[14px] bg-warning-tint px-4 py-2.5 text-[13px] text-warning">
          Example week from the design: the real departures appear when the Booking module is connected. Scheduling, changing and cancelling trips arrive with it.
        </p>
      )}
      {week.isPending && <Skeleton className="h-[520px] rounded-[22px]" />}
      {week.isError && <ErrorState error={week.error} onRetry={() => week.refetch()} />}
      {week.data && (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
          <WeekGrid week={week.data} selected={selected?.trip.id} onSelect={(id) => set({ week: weekStart, trip: id })} />
          <div className="flex flex-col gap-4">
            <Attention alerts={week.data.attention} />
            {selected && <TripPanel route={selected.route} trip={selected.trip} />}
          </div>
        </div>
      )}
    </>
  );
}

// "Week of 7 to 13 December · 46 departures from Douala · Akwa"
function subtitle(w: ScheduleWeek, count: number) {
  const from = w.branch ? ` from ${w.branch.city} · ${w.branch.name}` : '';
  return `Week of ${weekLabel(w.weekStart, true)} · ${count} departure${count === 1 ? '' : 's'}${from}`;
}

function WeekNav({ weekStart, onChange }: Readonly<{ weekStart: string; onChange: (start: string) => void }>) {
  const arrow = 'flex h-9 w-9 items-center justify-center rounded-full text-ink hover:bg-soft';
  return (
    <div className="flex h-11 items-center gap-1 rounded-full bg-surface px-1.5">
      <button type="button" aria-label="Previous week" className={arrow} onClick={() => onChange(addDays(weekStart, -7))}>
        <Icon name="chevronRight" size={16} className="rotate-180" />
      </button>
      <span className="min-w-[96px] text-center text-sm font-bold text-ink">{weekLabel(weekStart)}</span>
      <button type="button" aria-label="Next week" className={arrow} onClick={() => onChange(addDays(weekStart, 7))}>
        <Icon name="chevronRight" size={16} />
      </button>
    </div>
  );
}

function Legend() {
  const states: TripState[] = ['selling', 'full', 'noDriver', 'blocked'];
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-2 text-[13px] text-body">
      {states.map((s) => (
        <span key={s} className="flex items-center gap-2">
          <span className={`h-3 w-3 rounded ${STATE[s].card}`} />
          {STATE[s].legend}
        </span>
      ))}
    </div>
  );
}

function WeekGrid({ week, selected, onSelect }: Readonly<{ week: ScheduleWeek; selected?: string; onSelect: (id: string) => void }>) {
  const days = weekDays(week.weekStart);
  return (
    <Panel label="Week of departures">
      <Legend />
      {week.routes.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted">No route leaves from your branch yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[980px] table-fixed border-separate border-spacing-1.5 text-sm">
            <thead>
              <tr>
                <th className="w-[170px] px-2 py-2 text-left align-bottom">
                  <span className="block text-xs font-bold text-muted">Route</span>
                  <span className="block text-[11px] font-normal text-muted">from {week.routes[0].originCity}</span>
                </th>
                {days.map((d) => (
                  <th key={d} className={`rounded-[14px] px-2 py-3 text-left text-sm font-bold text-ink ${d === dayOf(new Date().toISOString()) ? 'bg-primary-tint' : 'bg-soft'}`}>
                    {dayLabel(d)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {week.routes.map((r) => (
                <RouteRow key={r.id} route={r} days={days} selected={selected} onSelect={onSelect} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function RouteRow({ route: r, days, selected, onSelect }: Readonly<{ route: ScheduleRoute; days: string[]; selected?: string; onSelect: (id: string) => void }>) {
  return (
    <tr>
      <th scope="row" className="border-t border-line px-2 py-3 text-left align-top">
        <span className="block text-[15px] font-bold text-ink">
          {r.originCity} → {r.destinationCity}
        </span>
        <span className="block text-xs font-normal text-muted">
          {duration(r.durationMinutes)} · {fcfa(r.basePrice)}
        </span>
      </th>
      {days.map((d) => (
        <td key={d} className="border-t border-line align-top">
          <div className="flex flex-col gap-1.5 py-1.5">
            {r.trips
              .filter((t) => dayOf(t.departureAt) === d)
              .map((t) => (
                <TripCard key={t.id} trip={t} selected={t.id === selected} onSelect={() => onSelect(t.id)} />
              ))}
            <span aria-hidden="true" className="flex h-9 items-center justify-center rounded-[12px] border border-dashed border-field text-muted">
              +
            </span>
          </div>
        </td>
      ))}
    </tr>
  );
}

function TripCard({ trip: t, selected, onSelect }: Readonly<{ trip: ScheduleTrip; selected: boolean; onSelect: () => void }>) {
  const state = tripState(t);
  const pct = sold(t);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`flex flex-col gap-1 rounded-[12px] px-2.5 py-2 text-left ${STATE[state].card} ${selected ? 'ring-2 ring-primary' : ''}`}
    >
      <span className="flex items-baseline justify-between gap-1 text-[13px] font-extrabold">
        {clock(t.departureAt)}
        <span className="text-xs font-bold">{state === 'blocked' ? 'blocked' : `${pct}%`}</span>
      </span>
      <span className="font-mono text-[11px] font-bold">{t.bus.plateNumber}</span>
      <span className="block h-1 rounded-full bg-surface/70">
        <span className={`block h-1 rounded-full ${STATE[state].bar}`} style={{ width: `${pct}%` }} />
      </span>
    </button>
  );
}

const ALERT: Record<ScheduleAlert['kind'], { title: string; icon: IconName; tile: string; text: string }> = {
  BUS_IN_MAINTENANCE: { title: 'Bus in maintenance', icon: 'wrench', tile: 'bg-danger-tint text-danger', text: 'text-danger' },
  NO_DRIVER: { title: 'No driver', icon: 'users', tile: 'bg-warning-tint text-warning', text: 'text-warning' },
  LICENCE_EXPIRES: { title: 'Licence expires', icon: 'file', tile: 'bg-warning-tint text-warning', text: 'text-warning' },
  SERVICE_DUE: { title: 'Service due', icon: 'clock', tile: 'bg-primary-tint text-primary-dark', text: 'text-primary-dark' },
};

function Attention({ alerts }: Readonly<{ alerts: ScheduleAlert[] }>) {
  return (
    <Panel
      title="Needs attention"
      label="Needs attention"
      actions={alerts.length > 0 && <span className="rounded-full bg-danger-tint px-2.5 py-[3px] text-xs font-bold text-danger">{alerts.length}</span>}
    >
      {alerts.length === 0 ? (
        <p className="text-[13px] text-muted">Nothing to fix this week.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {alerts.map((a) => {
            const look = ALERT[a.kind];
            return (
              <li key={a.kind + a.message} className="flex gap-3 rounded-[14px] bg-soft p-3">
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${look.tile}`}>
                  <Icon name={look.icon} size={17} />
                </span>
                <span>
                  <span className={`block text-[13px] font-bold ${look.text}`}>{look.title}</span>
                  <span className="block text-[13px] text-body">{a.message}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

const STATUS_LABEL: Record<ScheduleTrip['status'], string> = {
  SCHEDULED: 'Scheduled',
  BOARDING: 'Boarding',
  DEPARTED: 'Departed',
  ARRIVED: 'Arrived',
  CANCELLED: 'Cancelled',
};

function TripPanel({ route, trip: t }: Readonly<{ route: ScheduleRoute; trip: ScheduleTrip }>) {
  const tiles: [string, string][] = [
    ['Bus', `${t.bus.plateNumber} · ${t.bus.capacity} seats`],
    ['Driver', t.driver?.name ?? 'No driver yet'],
    ['Price', fcfa(t.price)],
    ['Arrival', `${clock(t.arrivalEta)} at ${t.arrivalBranch}`],
    ['Parcels loaded', String(t.parcelsLoaded)],
    ['Status', t.bus.status === 'ACTIVE' ? STATUS_LABEL[t.status] : 'Not on sale (bus in maintenance)'],
  ];
  return (
    <Panel title={`${longDay(t.departureAt)} · ${clock(t.departureAt)} · ${route.originCity} → ${route.destinationCity}`} label="Selected trip">
      <div className="grid grid-cols-2 gap-2">
        {tiles.map(([k, v]) => (
          <div key={k} className="rounded-[14px] bg-soft px-3 py-2.5">
            <span className="block text-xs text-muted">{k}</span>
            <span className="block text-sm font-bold text-ink">{v}</span>
          </div>
        ))}
      </div>
      <div>
        <div className="mb-1.5 flex justify-between text-[13px]">
          <span className="font-bold text-ink">
            {t.seatsSold} of {t.bus.capacity} seats sold
          </span>
          <span className="text-muted">{sold(t)}%</span>
        </div>
        <div className="h-2 rounded-full bg-chip">
          <div className="h-2 rounded-full bg-primary" style={{ width: `${sold(t)}%` }} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" disabled={USE_EXAMPLE_WEEK}>
          Change bus or driver
        </Button>
        <Button variant="danger" disabled={USE_EXAMPLE_WEEK}>
          Cancel trip
        </Button>
      </div>
    </Panel>
  );
}
