import { useState } from 'react';
import type { BusRow, FleetStats } from '@contracts/api-types';
import { PageHeader } from '../../app/AppLayout';
import { Button } from '../../components/ui/Button';
import { Badge, Card, EmptyState, ErrorState, Skeleton, SkeletonRows } from '../../components/ui/Feedback';
import { Icon, type IconName } from '../../components/ui/Icon';
import { FilterTabs, SearchBox, useUrlFilters } from '../../components/ui/ListTools';
import { compact } from '../../lib/format';
import { useMe } from '../auth/auth.api';
import { BusPanel } from './BusPanel';
import { BusDialog, FuelDialog, MaintenanceDialog } from './FleetDialogs';
import { useBuses, useFleetStats, type BusStatus } from './fleet.api';
import { STATUS, fuelUse, km, serviceWarning, shortDay } from './fleet-ui';

const PAGE_SIZE = 8;

type Dialog = { kind: 'bus'; bus: BusRow | null } | { kind: 'maintenance' } | { kind: 'fuel' } | null;

// Web · Fleet (design canvas, page "Web dashboard"). The fleet manager (and the owner) adds buses, opens and
// completes maintenance and records fuel; a branch manager only reads. The server checks the roles again.
export function FleetPage() {
  const { get, page, set } = useUrlFilters();
  const status = get('status') as BusStatus | undefined;
  const q = get('q');
  const list = useBuses({ status, q, page, limit: PAGE_SIZE });
  const stats = useFleetStats();
  const me = useMe().data;
  const canEdit = me?.role === 'FLEET_MANAGER' || me?.role === 'AGENCY_OWNER';
  const [dialog, setDialog] = useState<Dialog>(null);
  // The selected bus lives in the URL (?bus=): refresh and the back button keep it. Default: the first of the list.
  const selected = get('bus') ?? list.data?.items[0]?.id;
  const select = (id: string) => set({ bus: id, page: String(page) });

  return (
    <>
      <PageHeader
        title="Fleet"
        subtitle={stats.data ? subtitle(stats.data) : 'Your buses, their maintenance and fuel.'}
        actions={
          canEdit && (
            <>
              <PillButton onClick={() => setDialog({ kind: 'fuel' })}>Record fuel</PillButton>
              <PillButton onClick={() => setDialog({ kind: 'maintenance' })}>Open maintenance</PillButton>
              <Button icon="plus" className="rounded-full" onClick={() => setDialog({ kind: 'bus', bus: null })}>
                Add bus
              </Button>
            </>
          )
        }
      />

      <Counters stats={stats} />

      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <Card padded={false}>
          <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
            <FilterTabs label="Status" tabs={tabs(stats.data)} value={status} onChange={(v) => set({ status: v, bus: undefined })} />
            <SearchBox value={q} onSearch={(v) => set({ q: v, bus: undefined })} placeholder="Search a plate" />
          </div>
          <BusTable list={list} q={q} status={status} selected={selected} onSelect={select} canEdit={canEdit} onAdd={() => setDialog({ kind: 'bus', bus: null })} />
          {list.data && list.data.total > 0 && (
            <NumberPager page={page} total={list.data.total} shown={list.data.items.length} onPage={(p) => set({ page: String(p), bus: undefined })} />
          )}
        </Card>
        {selected && <BusPanel busId={selected} canEdit={canEdit} onEdit={(bus) => setDialog({ kind: 'bus', bus })} />}
      </div>

      {dialog?.kind === 'bus' && <BusDialog bus={dialog.bus} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'maintenance' && <MaintenanceDialog busId={selected} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'fuel' && <FuelDialog busId={selected} onClose={() => setDialog(null)} />}
    </>
  );
}

// "19 buses · 2 in maintenance · 1 service overdue"
function subtitle(s: FleetStats) {
  const parts = [`${s.total} ${s.total === 1 ? 'bus' : 'buses'}`, `${s.inMaintenance} in maintenance`];
  if (s.serviceOverdue) parts.push(`${s.serviceOverdue} service${s.serviceOverdue === 1 ? '' : 's'} overdue`);
  return parts.join(' · ');
}

function tabs(s: FleetStats | undefined): { label: string; value?: BusStatus }[] {
  const n = (v: number | undefined) => (v === undefined ? '' : ` ${v}`);
  return [
    { label: `All${n(s?.total)}` },
    { label: `Active${n(s?.active)}`, value: 'ACTIVE' },
    { label: `In maintenance${n(s?.inMaintenance)}`, value: 'IN_MAINTENANCE' },
    { label: `Out of service${n(s?.outOfService)}`, value: 'OUT_OF_SERVICE' },
  ];
}

function PillButton({ onClick, children }: Readonly<{ onClick: () => void; children: string }>) {
  return (
    <button type="button" onClick={onClick} className="flex h-11 items-center gap-1.5 rounded-full bg-surface px-[18px] text-sm font-bold text-ink hover:bg-soft">
      <Icon name="plus" size={16} /> {children}
    </button>
  );
}

function Counters({ stats }: Readonly<{ stats: ReturnType<typeof useFleetStats> }>) {
  if (stats.isPending) return <Skeleton className="h-[132px] rounded-[22px]" />;
  if (stats.isError) return <ErrorState error={stats.error} onRetry={() => stats.refetch()} />;
  const s = stats.data;
  const fuel = s.fuelThisMonth.litersPer100Km;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      <Counter icon="bus" tile="bg-success-tint text-success" label="Active" value={String(s.active)} unit={`/ ${s.total}`} chip={{ text: 'can be put on trips', tone: 'green' }} />
      <Counter
        icon="wrench"
        tile="bg-warning-tint text-warning"
        label="In maintenance"
        value={String(s.inMaintenance)}
        chip={s.tripsBlocked ? { text: `${s.tripsBlocked} trips blocked`, tone: 'red' } : undefined}
      />
      <Counter
        icon="clock"
        tile="bg-primary-tint text-primary-dark"
        label="Service due"
        value={String(s.serviceDue)}
        unit="this week"
        chip={s.serviceOverdue ? { text: `${s.serviceOverdue} overdue`, tone: 'red' } : undefined}
      />
      <Counter
        icon="fuel"
        tile="bg-violet-tint text-violet"
        label="Fuel this month"
        value={compact(s.fuelThisMonth.cost)}
        unit="FCFA"
        chip={fuel === null ? undefined : { text: `${fuel} L / 100 km on average`, tone: 'grey' }}
      />
    </div>
  );
}

function Counter({ icon, tile, label, value, unit, chip }: Readonly<{
  icon: IconName;
  tile: string;
  label: string;
  value: string;
  unit?: string;
  chip?: { text: string; tone: 'green' | 'red' | 'grey' };
}>) {
  return (
    <section aria-label={label} className="flex flex-col gap-2.5 rounded-[22px] bg-surface px-5 py-4">
      <span className="flex items-center gap-2.5">
        <span className={`flex h-9 w-9 items-center justify-center rounded-full ${tile}`}>
          <Icon name={icon} size={17} />
        </span>
        <span className="text-sm font-bold text-ink">{label}</span>
      </span>
      <span className="text-[30px] font-extrabold leading-none tracking-[-0.5px] text-ink">
        {value}
        {unit && <span className="ml-1.5 text-sm font-semibold tracking-normal text-muted">{unit}</span>}
      </span>
      {chip && (
        <span className="self-start">
          <Badge tone={chip.tone}>{chip.text}</Badge>
        </span>
      )}
    </section>
  );
}

function emptyTitle(q?: string, status?: BusStatus) {
  if (q) return `No bus matches "${q}"`;
  return status ? 'No bus with this status' : 'No bus yet';
}

function BusTable({ list, q, status, selected, onSelect, canEdit, onAdd }: Readonly<{
  list: ReturnType<typeof useBuses>;
  q?: string;
  status?: BusStatus;
  selected?: string;
  onSelect: (id: string) => void;
  canEdit: boolean;
  onAdd: () => void;
}>) {
  if (list.isPending) return <SkeletonRows rows={PAGE_SIZE} cols={6} />;
  if (list.isError) return <ErrorState error={list.error} onRetry={() => list.refetch()} />;
  if (list.data.items.length === 0)
    return (
      <EmptyState
        icon={q ? 'search' : 'bus'}
        title={emptyTitle(q, status)}
        text={q ? 'Check the plate number.' : 'Add your buses: trips can only be scheduled on an active bus.'}
        action={canEdit && !q && !status ? <Button icon="plus" onClick={onAdd}>Add bus</Button> : undefined}
      />
    );
  return (
    <div className={`overflow-x-auto p-2 transition-opacity ${list.isPlaceholderData ? 'opacity-60' : ''}`}>
      <table className="w-full min-w-[760px] border-separate border-spacing-y-1 text-sm">
        <thead>
          <tr className="text-left text-xs font-bold text-muted">
            <th className="px-3 py-2">Bus</th>
            <th className="px-3 py-2">Class</th>
            <th className="px-3 py-2">Status</th>
            <th className="px-3 py-2 text-right">Odometer</th>
            <th className="px-3 py-2">Next service</th>
            <th className="px-3 py-2 text-right">Fuel use</th>
          </tr>
        </thead>
        <tbody>
          {list.data.items.map((b) => (
            <BusRowView key={b.id} bus={b} selected={b.id === selected} onSelect={() => onSelect(b.id)} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BusRowView({ bus: b, selected, onSelect }: Readonly<{ bus: BusRow; selected: boolean; onSelect: () => void }>) {
  const warning = serviceWarning(b.nextServiceDue, b.serviceDueSoon);
  // The selected row has a blue outline, like the design
  const cell = `py-3 ${selected ? 'border-y border-primary bg-primary-tint/40' : 'border-y border-transparent'}`;
  return (
    <tr data-selected={selected || undefined} className="hover:bg-soft">
      <td className={`${cell} rounded-l-[14px] border-l px-3`}>
        <button type="button" onClick={onSelect} className="flex items-center gap-3 text-left">
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${STATUS[b.status].tile}`}>
            <Icon name="bus" size={17} />
          </span>
          <span>
            <span className="block font-mono font-bold text-ink">{b.plateNumber}</span>
            <span className="block text-xs text-muted">
              {b.model} · {b.capacity} seats
            </span>
          </span>
        </button>
      </td>
      <td className={`${cell} px-3 text-body`}>{b.busClass === 'VIP' ? 'VIP' : 'Classic'}</td>
      <td className={`${cell} px-3`}>
        <Badge tone={STATUS[b.status].tone}>{STATUS[b.status].label}</Badge>
      </td>
      <td className={`${cell} px-3 text-right tabular-nums text-body`}>{km(b.odometerKm)}</td>
      <td className={`${cell} px-3`}>
        {b.nextServiceDue ? (
          <span className="flex flex-col">
            <span className="text-body">{shortDay(b.nextServiceDue)}</span>
            {warning && <span className={`text-xs font-bold ${warning.tone === 'red' ? 'text-danger' : 'text-warning'}`}>{warning.label}</span>}
          </span>
        ) : (
          <span className="text-muted">Not planned</span>
        )}
      </td>
      <td className={`${cell} rounded-r-[14px] border-r px-3 text-right tabular-nums text-body`}>{fuelUse(b.fuelLitersPer100Km)}</td>
    </tr>
  );
}

// "8 of 19 buses" and one button per page, like the design
function NumberPager({ page, total, shown, onPage }: Readonly<{ page: number; total: number; shown: number; onPage: (p: number) => void }>) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  return (
    <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-3 text-sm">
      <span className="text-muted">
        {shown} of {total} {total === 1 ? 'bus' : 'buses'}
      </span>
      {pages > 1 && (
        <nav aria-label="Pages" className="flex gap-1">
          {Array.from({ length: pages }, (_, i) => i + 1).map((p) => (
            <button
              key={p}
              type="button"
              aria-current={p === page ? 'page' : undefined}
              onClick={() => onPage(p)}
              className={`h-8 min-w-8 rounded-full px-2 text-[13px] font-bold ${p === page ? 'bg-chip text-ink' : 'text-muted hover:bg-soft'}`}
            >
              {p}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
