import type { ReactNode } from 'react';
import type { LiveMap } from '@contracts/api-types';
import { PageHeader } from '../../app/AppLayout';
import { EmptyState, ErrorState, Skeleton } from '../../components/ui/Feedback';
import { Icon } from '../../components/ui/Icon';
import { FilterTabs, SearchBox, useUrlFilters } from '../../components/ui/ListTools';
import { fcfa } from '../../lib/format';
import { useLiveMap } from './live.api';
import { BusLivePanel, CourierPanel, StatusBadge } from './LivePanels';
import { LiveMapView } from './LiveMapView';
import { busItem, busProgress, clock, courierItem, courierStops, lateBy, matches, useNow, type LiveItem } from './live-ui';

type Tab = 'buses' | 'couriers' | 'late';

// Web · Live tracking (design canvas, page "Web dashboard"): every bus on the road and every courier out,
// on a list, a map and a panel. Positions come from the drivers' phones (staff app) every 30 s.
export function LiveTrackingPage() {
  const { get, set } = useUrlFilters();
  const tab = get('tab') as Tab | undefined;
  const q = get('q');
  const live = useLiveMap();
  const now = useNow();

  const all = live.data ? toItems(live.data) : [];
  const shown = all.filter((i) => inTab(i, tab) && (!q || matches(i, q)));
  const selected = all.find((i) => i.key === get('sel')) ?? shown[0];
  const select = (key: string) => set({ sel: key, tab, q });
  const updated = live.dataUpdatedAt ? `updated ${Math.max(0, Math.round((now - live.dataUpdatedAt) / 1000))} s ago` : 'loading';

  return (
    <>
      <PageHeader title="Live tracking" subtitle="Buses on the road and couriers out for delivery. Refreshed every 15 seconds." />
      <div className="flex flex-wrap items-center gap-3">
        <FilterTabs label="Show" tabs={tabs(all)} value={tab} onChange={(v) => set({ tab: v, q })} />
        <SearchBox value={q} onSearch={(v) => set({ q: v, tab })} placeholder="Courier, plate, city..." />
      </div>
      {live.isPending && <Skeleton className="h-[560px] rounded-[22px]" />}
      {live.isError && <ErrorState error={live.error} onRetry={() => live.refetch()} />}
      {live.data && (
        <div className="grid items-start gap-4 xl:grid-cols-[320px_minmax(0,1fr)_340px]">
          <ItemList items={shown} selected={selected?.key} onSelect={select} now={now} empty={all.length === 0} />
          <div className="h-[560px] xl:sticky xl:top-4">
            <LiveMapView items={shown} selected={selected?.key} onSelect={select} updated={updated} />
          </div>
          {selected?.kind === 'courier' && <CourierPanel courier={selected.courier} />}
          {selected?.kind === 'bus' && <BusLivePanel bus={selected.bus} now={now} />}
        </div>
      )}
    </>
  );
}

const toItems = (m: LiveMap): LiveItem[] => [...m.couriers.map(courierItem), ...m.buses.map(busItem)];

function inTab(i: LiveItem, tab?: Tab) {
  if (tab === 'buses') return i.kind === 'bus';
  if (tab === 'couriers') return i.kind === 'courier';
  if (tab === 'late') return i.kind === 'bus' && i.bus.late;
  return true;
}

function tabs(all: LiveItem[]): { label: string; value?: Tab }[] {
  const count = (t?: Tab) => all.filter((i) => inTab(i, t)).length;
  return [
    { label: `All ${count()}` },
    { label: `Buses ${count('buses')}`, value: 'buses' },
    { label: `Couriers ${count('couriers')}`, value: 'couriers' },
    { label: `Late ${count('late')}`, value: 'late' },
  ];
}

function ItemList({ items, selected, onSelect, now, empty }: Readonly<{ items: LiveItem[]; selected?: string; onSelect: (key: string) => void; now: number; empty: boolean }>) {
  if (items.length === 0)
    return (
      <EmptyState
        icon="pin"
        title={empty ? 'Nobody on the road right now' : 'Nothing matches'}
        text={empty ? 'Buses appear when their trip is boarding or on the road, couriers when they have parcels to deliver.' : 'Try another tab or search.'}
      />
    );
  return (
    <ul className="flex flex-col gap-2.5">
      {items.map((i) => (
        <li key={i.key}>
          <button
            type="button"
            onClick={() => onSelect(i.key)}
            aria-pressed={i.key === selected}
            className={`w-full rounded-[22px] px-4 py-3.5 text-left transition-colors ${i.key === selected ? 'bg-inverse text-white' : 'bg-surface text-ink hover:bg-soft'}`}
          >
            {i.kind === 'bus' ? <BusCard item={i} now={now} dark={i.key === selected} /> : <CourierCard item={i} dark={i.key === selected} />}
          </button>
        </li>
      ))}
    </ul>
  );
}

function CardHead({ icon, title, sub, dark, badge }: Readonly<{ icon: 'bus' | 'bike'; title: string; sub: string; dark: boolean; badge?: ReactNode }>) {
  return (
    <span className="flex items-start gap-3">
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${dark ? 'bg-white text-ink' : 'bg-soft text-body'}`}>
        <Icon name={icon} size={18} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-bold">{title}</span>
        <span className={`block truncate text-xs ${dark ? 'text-white/70' : 'text-muted'}`}>{sub}</span>
      </span>
      {badge}
    </span>
  );
}

function Figures({ items, dark }: Readonly<{ items: [string, string][]; dark: boolean }>) {
  return (
    <span className="mt-3 grid grid-cols-2 gap-2">
      {items.map(([k, v]) => (
        <span key={k}>
          <span className={`block text-xs ${dark ? 'text-white/70' : 'text-muted'}`}>{k}</span>
          <span className="block text-[17px] font-extrabold">{v}</span>
        </span>
      ))}
    </span>
  );
}

function Progress({ value, right, tone, dark }: Readonly<{ value: number; right: string; tone: string; dark: boolean }>) {
  return (
    <span className="mt-3 block">
      <span className="mb-1.5 flex justify-between text-xs font-bold">
        <span>Progress {value}%</span>
        <span className={dark ? 'text-white/80' : 'text-muted'}>{right}</span>
      </span>
      <span className={`block h-1.5 rounded-full ${dark ? 'bg-white/15' : 'bg-chip'}`}>
        <span className={`block h-1.5 rounded-full ${tone}`} style={{ width: `${value}%` }} />
      </span>
    </span>
  );
}

function BusCard({ item, now, dark }: Readonly<{ item: Extract<LiveItem, { kind: 'bus' }>; now: number; dark: boolean }>) {
  const b = item.bus;
  return (
    <>
      <CardHead icon="bus" title={b.busPlate} sub={`Bus · ${b.driverName ?? 'no driver'} · ${b.from} → ${b.to}`} dark={dark} badge={<StatusBadge bus={b} />} />
      <Figures dark={dark} items={[['Passengers', `${b.passengers}`], ['Parcels', `${b.parcels}`]]} />
      <Progress dark={dark} value={busProgress(b, now)} right={b.late ? lateBy(b, now) : `ETA ${clock(b.arrivalEta)}`} tone={b.late ? 'bg-danger-solid' : 'bg-primary'} />
    </>
  );
}

function CourierCard({ item, dark }: Readonly<{ item: Extract<LiveItem, { kind: 'courier' }>; dark: boolean }>) {
  const c = item.courier;
  const { done, total, progress } = courierStops(c);
  return (
    <>
      <CardHead icon="bike" title={c.name} sub={['Courier', c.branch].filter(Boolean).join(' · ')} dark={dark} />
      <Figures dark={dark} items={[['Delivered', `${c.delivered} / ${total}`], ['Cash to remit', fcfa(c.cashToRemit)]]} />
      <Progress dark={dark} value={progress} right={`${total - done} to go`} tone="bg-warning" />
    </>
  );
}
