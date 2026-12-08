import { useState } from 'react';
import type { BusDetail, BusRow, FuelLogRow, MaintenanceRecord } from '@contracts/api-types';
import { Button } from '../../components/ui/Button';
import { Badge, ErrorState, Panel, Skeleton } from '../../components/ui/Feedback';
import { FormError, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { useToast } from '../../components/ui/Toast';
import { compact, fcfa } from '../../lib/format';
import { errorMessage, fieldError } from '../../lib/api';
import { useBusDetail, useCompleteMaintenance } from './fleet.api';
import { MAINTENANCE_TYPE, STATUS, amount, dayMonth, fromDateInput, fuelUse, km, monthDay, shortDay, time } from './fleet-ui';

const FILLS_LISTED = 3;

// Right column of the Fleet page: the selected bus, its fuel fills and its maintenance history
export function BusPanel({ busId, canEdit, onEdit }: Readonly<{ busId: string; canEdit: boolean; onEdit: (bus: BusRow) => void }>) {
  const detail = useBusDetail(busId);
  if (detail.isPending) return <Skeleton className="h-[520px] rounded-[22px]" />;
  if (detail.isError)
    return (
      <Panel>
        <ErrorState error={detail.error} onRetry={() => detail.refetch()} />
      </Panel>
    );
  const d = detail.data;
  return (
    <div className="flex flex-col gap-4">
      <BusCard d={d} canEdit={canEdit} onEdit={onEdit} />
      <FuelFills fills={d.fuelFills} />
      <History records={d.maintenance} />
    </div>
  );
}

function BusCard({ d, canEdit, onEdit }: Readonly<{ d: BusDetail; canEdit: boolean; onEdit: (bus: BusRow) => void }>) {
  const { bus } = d;
  return (
    <Panel label={`Bus ${bus.plateNumber}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-mono text-[22px] font-bold tracking-[1px] text-ink">{bus.plateNumber}</h2>
          <p className="text-[13px] text-muted">
            {bus.model} · {bus.capacity} seats · {bus.busClass === 'VIP' ? 'VIP' : 'Classic'}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Badge tone={STATUS[bus.status].tone}>{STATUS[bus.status].label}</Badge>
          {canEdit && (
            <button type="button" onClick={() => onEdit(bus)} className="rounded-full px-2.5 py-1 text-xs font-bold text-primary hover:bg-soft">
              Edit
            </button>
          )}
        </div>
      </div>

      {d.tripsBlocked > 0 && (
        <p className="flex gap-2.5 rounded-[14px] bg-danger-tint px-3 py-2.5 text-[13px] text-danger">
          <Icon name="alert" size={18} />
          <span>
            <b>{d.tripsBlocked} upcoming trips blocked from sale</b> until the {bus.status === 'IN_MAINTENANCE' ? 'maintenance is completed' : 'bus is active again'}.
          </span>
        </p>
      )}

      {d.openMaintenance && <OpenMaintenance record={d.openMaintenance} odometerKm={bus.odometerKm} canEdit={canEdit} />}

      <div className="grid grid-cols-2 gap-2.5">
        <Tile label="Odometer" value={km(bus.odometerKm)} />
        <Tile label="Fuel use" value={fuelUse(bus.fuelLitersPer100Km)} />
        <Tile label="Next service" value={bus.nextServiceDue ? shortDay(bus.nextServiceDue) : 'Not planned'} />
        <Tile label="Spent this year" value={`${compact(d.spentThisYear)} FCFA`} />
      </div>
    </Panel>
  );
}

function Tile({ label, value }: Readonly<{ label: string; value: string }>) {
  return (
    <div className="rounded-[14px] bg-soft px-3.5 py-2.5">
      <span className="block text-xs text-muted">{label}</span>
      <span className="block text-[15px] font-bold text-ink">{value}</span>
    </div>
  );
}

// The open record, and for the fleet manager the form that puts the bus back on trips
function OpenMaintenance({ record, odometerKm, canEdit }: Readonly<{ record: MaintenanceRecord; odometerKm: number; canEdit: boolean }>) {
  const toast = useToast();
  const complete = useCompleteMaintenance();
  const [odometer, setOdometer] = useState(String(odometerKm));
  const [nextService, setNextService] = useState('');
  const submit = () =>
    complete.mutate(
      { id: record.id, odometerKm: Number(odometer), nextServiceDue: nextService ? fromDateInput(nextService) : undefined },
      { onSuccess: () => toast(`${record.busPlate} is back on trips`) },
    );
  return (
    <div className="flex flex-col gap-3 rounded-[16px] border border-line p-3.5">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-bold uppercase tracking-[0.5px] text-muted">Open · {MAINTENANCE_TYPE[record.type].label}</span>
        <span className="text-muted">
          Since {shortDay(record.startedAt)}, {time(record.startedAt)}
        </span>
      </div>
      <p className="text-[15px] font-bold text-ink">{record.description}</p>
      <div className="flex items-center justify-between text-[13px]">
        <span className="text-muted">Cost (sent to Finance)</span>
        <span className="font-bold text-ink">{record.cost ? fcfa(record.cost) : 'Not known yet'}</span>
      </div>
      {canEdit && (
        <>
          <div className="grid grid-cols-2 gap-2.5">
            <TextField label="Odometer now" type="number" min={odometerKm} value={odometer} onChange={(e) => setOdometer(e.target.value)} error={fieldError(complete.error, 'odometerKm')} />
            <TextField label="Next service" type="date" value={nextService} onChange={(e) => setNextService(e.target.value)} error={fieldError(complete.error, 'nextServiceDue')} />
          </div>
          <FormError message={complete.error && !fieldError(complete.error, 'odometerKm') ? errorMessage(complete.error) : null} />
          <Button onClick={submit} loading={complete.isPending}>
            Complete maintenance · bus back on trips
          </Button>
        </>
      )}
    </div>
  );
}

function FuelFills({ fills }: Readonly<{ fills: FuelLogRow[] }>) {
  const oldestFirst = [...fills].reverse();
  const max = Math.max(1, ...fills.map((f) => f.liters));
  return (
    <Panel title="Fuel fills" label="Fuel fills" actions={<span className="text-xs text-muted">full-tank method</span>}>
      {fills.length === 0 ? (
        <p className="text-[13px] text-muted">No fuel recorded for this bus yet.</p>
      ) : (
        <>
          <div role="img" aria-label="Litres per fill, oldest to newest" className="flex items-end gap-2">
            {oldestFirst.map((f, i) => (
              <div key={f.id} className="flex flex-1 flex-col items-center gap-1.5">
                <span
                  title={`${f.liters} L · ${monthDay(f.filledAt)}`}
                  className={`tp-bar w-full max-w-[26px] rounded-lg ${i === oldestFirst.length - 1 ? 'bg-primary' : 'bg-bar-soft'}`}
                  style={{ height: `${Math.max(10, Math.round((f.liters / max) * 76))}px`, animationDelay: `${i * 40}ms` }}
                />
                <span className="text-[10px] text-muted">{monthDay(f.filledAt)}</span>
              </div>
            ))}
          </div>
          <ul className="divide-y divide-line border-t border-line">
            {fills.slice(0, FILLS_LISTED).map((f) => (
              <li key={f.id} className="flex items-start justify-between gap-3 py-2.5">
                <span>
                  <span className="block text-sm font-bold text-ink">
                    {f.liters} L · {fcfa(f.cost)}
                  </span>
                  <span className="block text-xs text-muted">
                    {shortDay(f.filledAt)} · {f.recordedBy}
                    {f.byDriver ? ' (driver)' : ''}
                  </span>
                </span>
                <span className="shrink-0 text-xs text-muted">{km(f.odometerKm)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

// "12 Oct → 14 Oct · reported by the driver", or "Since Tue 1 Dec · open"
function when(r: MaintenanceRecord) {
  const span = r.completedAt ? `${dayMonth(r.startedAt)} → ${dayMonth(r.completedAt)}` : `Since ${shortDay(r.startedAt)} · open`;
  return r.type === 'BREAKDOWN' ? `${span} · reported by the driver` : span;
}

function History({ records }: Readonly<{ records: MaintenanceRecord[] }>) {
  return (
    <Panel title="Maintenance history" label="Maintenance history">
      {records.length === 0 ? (
        <p className="text-[13px] text-muted">No maintenance recorded for this bus yet.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {records.map((r) => {
            const t = MAINTENANCE_TYPE[r.type];
            return (
              <li key={r.id} className="flex items-start gap-3">
                <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${t.tile}`}>
                  <Icon name={t.icon} size={17} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold text-ink">
                    {t.label} · {r.description}
                  </span>
                  <span className="block text-xs text-muted">{when(r)}</span>
                </span>
                <span className="shrink-0 text-sm font-bold text-ink">{r.cost ? amount(r.cost) : '—'}</span>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
