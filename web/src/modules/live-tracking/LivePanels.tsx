import { Link } from 'react-router';
import type { CourierStop, LiveBus, LiveCourier } from '@contracts/api-types';
import { Badge, ErrorState, Panel, Skeleton } from '../../components/ui/Feedback';
import { Icon } from '../../components/ui/Icon';
import { fcfa, initials } from '../../lib/format';
import { useCourierRoute } from './live.api';
import { busProgress, clock, courierStops, lateBy } from './live-ui';

function Tile({ label, value }: Readonly<{ label: string; value: string }>) {
  return (
    <div className="rounded-[14px] bg-soft px-3 py-2.5">
      <span className="block text-xs text-muted">{label}</span>
      <span className="block text-[15px] font-bold text-ink">{value}</span>
    </div>
  );
}

// Right panel for a courier: who, how the day goes, and every stop of today
export function CourierPanel({ courier }: Readonly<{ courier: LiveCourier }>) {
  const route = useCourierRoute(courier.employeeId);
  const { done, total } = courierStops(courier);
  return (
    <Panel label={`Courier ${courier.name}`}>
      <div className="flex items-center gap-3">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-warning-tint text-[15px] font-extrabold text-warning">{initials(courier.name)}</span>
        <span>
          <span className="block text-[17px] font-bold text-ink">{courier.name}</span>
          <span className="block text-[13px] text-muted">Courier{courier.branch ? ` · ${courier.branch} branch` : ''}</span>
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {route.data?.phone ? (
          <a href={`tel:${route.data.phone}`} className="flex h-10 items-center justify-center rounded-xl bg-success-tint text-sm font-bold text-success">
            Call
          </a>
        ) : (
          <span className="flex h-10 items-center justify-center rounded-xl bg-soft text-sm font-bold text-muted">No phone</span>
        )}
        <Link to="/messages" className="flex h-10 items-center justify-center rounded-xl bg-primary-tint text-sm font-bold text-primary-dark">
          Message
        </Link>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Tile label="Delivered" value={`${courier.delivered} / ${total}`} />
        <Tile label="Refused" value={String(courier.refused)} />
        <Tile label="Cash" value={fcfa(courier.cashToRemit).replace(' FCFA', '')} />
      </div>
      <div className="flex items-center justify-between">
        <h3 className="text-[15px] font-bold text-ink">Stops today</h3>
        <span className="text-xs text-muted">
          {done} of {total} done
        </span>
      </div>
      <Stops route={route} />
    </Panel>
  );
}

function Stops({ route }: Readonly<{ route: ReturnType<typeof useCourierRoute> }>) {
  if (route.isPending) return <Skeleton className="h-40 rounded-[14px]" />;
  if (route.isError) return <ErrorState error={route.error} onRetry={() => route.refetch()} />;
  if (route.data.stops.length === 0) return <p className="text-[13px] text-muted">No stop today yet.</p>;
  const next = route.data.stops.findIndex((s) => s.status === 'TO_DELIVER');
  return (
    <ol className="flex flex-col gap-1">
      {route.data.stops.map((s, i) => (
        <StopRow key={s.trackingCode} stop={s} n={i + 1} isNext={i === next} />
      ))}
    </ol>
  );
}

const STOP = {
  DELIVERED: { tile: 'bg-success-tint text-success', text: 'Delivered · code ✓ · photo' },
  REFUSED: { tile: 'bg-danger-tint text-danger', text: 'Refused' },
  TO_DELIVER: { tile: 'bg-chip text-body', text: 'To deliver' },
} as const;

function StopRow({ stop: s, n, isNext }: Readonly<{ stop: CourierStop; n: number; isNext: boolean }>) {
  const look = STOP[s.status];
  const detail = s.status === 'REFUSED' && s.note ? `Refused: ${s.note}` : look.text;
  return (
    <li className={`flex items-start gap-3 rounded-[14px] px-2 py-2 ${isNext ? 'bg-warning-tint' : ''}`}>
      <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${isNext ? 'bg-warning text-white' : look.tile}`}>
        {s.status === 'DELIVERED' && <Icon name="check" size={14} strokeWidth={2.4} />}
        {s.status === 'REFUSED' && '!'}
        {s.status === 'TO_DELIVER' && n}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-bold text-ink">{s.place ?? s.trackingCode}</span>
        <span className={`block text-xs ${s.status === 'REFUSED' ? 'text-danger' : 'text-muted'}`}>{isNext ? `Next · receiver ${s.receiverName}` : detail}</span>
      </span>
      <span className="shrink-0 font-mono text-xs text-muted">{s.at ? clock(s.at) : s.trackingCode}</span>
    </li>
  );
}

// Right panel for a bus on a trip
export function BusLivePanel({ bus, now }: Readonly<{ bus: LiveBus; now: number }>) {
  const progress = busProgress(bus, now);
  return (
    <Panel label={`Bus ${bus.busPlate}`}>
      <div className="flex items-start justify-between gap-3">
        <span>
          <span className="block font-mono text-[20px] font-bold text-ink">{bus.busPlate}</span>
          <span className="block text-[13px] text-muted">
            {bus.from} → {bus.to}
          </span>
        </span>
        <StatusBadge bus={bus} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Tile label="Driver" value={bus.driverName ?? 'Not assigned'} />
        <Tile label="Passengers" value={`${bus.passengers} / ${bus.seats}`} />
        <Tile label="Departure" value={clock(bus.departureAt)} />
        <Tile label="Arrival (planned)" value={clock(bus.arrivalEta)} />
        <Tile label="Parcels on board" value={String(bus.parcels)} />
        <Tile label="Last position" value={bus.lastLocationAt ? clock(bus.lastLocationAt) : 'Not yet'} />
      </div>
      <div>
        <div className="mb-1.5 flex justify-between text-xs font-bold">
          <span className="text-body">Progress {progress}%</span>
          <span className={bus.late ? 'text-danger' : 'text-muted'}>{bus.late ? lateBy(bus, now) : `ETA ${clock(bus.arrivalEta)}`}</span>
        </div>
        <div className="h-2 rounded-full bg-chip">
          <div className={`h-2 rounded-full ${bus.late ? 'bg-danger-solid' : 'bg-primary'}`} style={{ width: `${progress}%` }} />
        </div>
      </div>
    </Panel>
  );
}

export function StatusBadge({ bus }: Readonly<{ bus: LiveBus }>) {
  if (bus.late) return <Badge tone="red">Late</Badge>;
  return bus.status === 'BOARDING' ? <Badge tone="amber">Boarding</Badge> : <Badge tone="green">On time</Badge>;
}
