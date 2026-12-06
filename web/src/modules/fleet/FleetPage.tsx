import { useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import type { BusClass, BusRow } from '@contracts/api-types';
import { PageHeader } from '../../app/AppLayout';
import { Button } from '../../components/ui/Button';
import { Badge, Card, EmptyState, ErrorState, SkeletonRows } from '../../components/ui/Feedback';
import { FormError, SelectField, TextField } from '../../components/ui/Field';
import { Icon, type IconName } from '../../components/ui/Icon';
import { FilterTabs, Pager, SearchBox, useUrlFilters } from '../../components/ui/ListTools';
import { useToast } from '../../components/ui/Toast';
import { ApiError, errorMessage, fieldError } from '../../lib/api';
import { useMe } from '../auth/auth.api';
import { useAddBus, useBusCount, useBuses, useUpdateBus, type BusChanges, type BusStatus, type NewBus } from './fleet.api';

const TABS: { label: string; value?: BusStatus }[] = [
  { label: 'All' },
  { label: 'Active', value: 'ACTIVE' },
  { label: 'In maintenance', value: 'IN_MAINTENANCE' },
  { label: 'Out of service', value: 'OUT_OF_SERVICE' },
];

const STATUS: Record<BusStatus, { label: string; tone: 'green' | 'amber' | 'grey' }> = {
  ACTIVE: { label: 'Active', tone: 'green' },
  IN_MAINTENANCE: { label: 'In maintenance', tone: 'amber' },
  OUT_OF_SERVICE: { label: 'Out of service', tone: 'grey' },
};

const km = (n: number) => `${n.toLocaleString('en-US')} km`;
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

// Web · Fleet. The fleet manager (and the owner) adds and updates buses; a branch manager only reads the list.
// The server checks the roles again: hiding the buttons is comfort, not security.
export function FleetPage() {
  const { get, page, set } = useUrlFilters();
  const status = get('status') as BusStatus | undefined;
  const q = get('q');
  const list = useBuses({ status, q, page });
  const me = useMe().data;
  const canEdit = me?.role === 'FLEET_MANAGER' || me?.role === 'AGENCY_OWNER';
  const [editing, setEditing] = useState<BusRow | 'new' | null>(null);

  return (
    <>
      <PageHeader
        title="Fleet"
        subtitle="Your buses, their next service and fuel use. A bus in maintenance cannot be put on a trip."
        actions={
          canEdit && (
            <Button icon="plus" onClick={() => setEditing('new')}>
              Add bus
            </Button>
          )
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Counter label="Buses" icon="bus" />
        <Counter label="Active" icon="check" status="ACTIVE" />
        <Counter label="In maintenance" icon="alert" status="IN_MAINTENANCE" />
        <Counter label="Out of service" icon="x" status="OUT_OF_SERVICE" />
      </div>

      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
          <FilterTabs label="Status" tabs={TABS} value={status} onChange={(v) => set({ status: v })} />
          <SearchBox value={q} onSearch={(v) => set({ q: v })} placeholder="Plate number" />
        </div>

        {list.isPending ? (
          <SkeletonRows rows={6} cols={6} />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : list.data.items.length === 0 ? (
          <EmptyState
            icon={q ? 'search' : 'bus'}
            title={q ? `No bus matches "${q}"` : status ? 'No bus with this status' : 'No bus yet'}
            text={q ? 'Check the plate number.' : 'Add your buses: trips can only be scheduled on an active bus.'}
            action={canEdit && !q && !status ? <Button icon="plus" onClick={() => setEditing('new')}>Add bus</Button> : undefined}
          />
        ) : (
          <div className={`overflow-x-auto transition-opacity ${list.isPlaceholderData ? 'opacity-60' : ''}`}>
            <table className="w-full min-w-[860px] text-sm">
              <thead>
                <tr className="text-left text-xs font-bold uppercase tracking-[0.5px] text-muted">
                  <th className="px-4 py-3">Bus</th>
                  <th className="px-4 py-3">Class · seats</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Odometer</th>
                  <th className="px-4 py-3 text-right">Fuel use</th>
                  <th className="px-4 py-3">Next service</th>
                  {canEdit && <th className="px-4 py-3" aria-label="Actions" />}
                </tr>
              </thead>
              <tbody className="divide-y divide-line border-t border-line">
                {list.data.items.map((b) => (
                  <tr key={b.id} className="hover:bg-soft">
                    <td className="px-4 py-3.5">
                      <span className="block font-mono font-bold text-ink">{b.plateNumber}</span>
                      <span className="block text-xs text-muted">{b.model}</span>
                    </td>
                    <td className="px-4 py-3.5 text-body">
                      {b.busClass === 'VIP' ? <Badge tone="violet">VIP</Badge> : <Badge>Classic</Badge>} <span className="ml-1">{b.capacity} seats</span>
                    </td>
                    <td className="px-4 py-3.5">
                      <Badge tone={STATUS[b.status].tone}>{STATUS[b.status].label}</Badge>
                    </td>
                    <td className="px-4 py-3.5 text-right tabular-nums text-body">{km(b.odometerKm)}</td>
                    <td className="px-4 py-3.5 text-right tabular-nums text-body">{b.fuelLitersPer100Km === null ? '—' : `${b.fuelLitersPer100Km} L / 100 km`}</td>
                    <td className="px-4 py-3.5">
                      {b.nextServiceDue ? (
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-body">{day(b.nextServiceDue)}</span>
                          {b.serviceDueSoon && <Badge tone={new Date(b.nextServiceDue) < new Date() ? 'red' : 'amber'}>{new Date(b.nextServiceDue) < new Date() ? 'Overdue' : 'Due soon'}</Badge>}
                        </span>
                      ) : (
                        <span className="text-muted">Not planned</span>
                      )}
                    </td>
                    {canEdit && (
                      <td className="px-4 py-3.5 text-right">
                        <Button variant="ghost" onClick={() => setEditing(b)}>
                          Edit
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {list.data && <Pager page={page} total={list.data.total} limit={list.data.limit} noun="buses" onPage={(p) => set({ page: String(p) })} />}
      </Card>

      {editing && <BusDialog bus={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function Counter({ label, icon, status }: { label: string; icon: IconName; status?: BusStatus }) {
  const count = useBusCount(status);
  return (
    <div className="flex items-center gap-3 rounded-[22px] bg-surface px-5 py-4">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-tint text-primary-dark">
        <Icon name={icon} size={19} />
      </span>
      <span>
        <span className="block text-[13px] text-muted">{label}</span>
        <span className="block text-[22px] font-extrabold text-ink">{count.data ?? '—'}</span>
      </span>
    </div>
  );
}

// Add a bus (bus = null) or edit one. Dates are typed as days; the server stores midnight UTC.
function BusDialog({ bus, onClose }: { bus: BusRow | null; onClose: () => void }) {
  const toast = useToast();
  const add = useAddBus();
  const update = useUpdateBus();
  const save = bus ? update : add;
  const [form, setForm] = useState({
    plateNumber: bus?.plateNumber ?? '',
    model: bus?.model ?? '',
    capacity: String(bus?.capacity ?? 70),
    busClass: (bus?.busClass ?? 'CLASSIC') as BusClass,
    odometerKm: String(bus?.odometerKm ?? 0),
    nextServiceDue: bus?.nextServiceDue?.slice(0, 10) ?? '',
    status: bus?.status ?? 'ACTIVE',
  });
  const field = (k: keyof typeof form) => ({
    value: form[k],
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value }),
    error: fieldError(save.error, k),
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const values = {
      model: form.model,
      capacity: Number(form.capacity),
      busClass: form.busClass,
      odometerKm: Number(form.odometerKm),
      nextServiceDue: form.nextServiceDue ? `${form.nextServiceDue}T00:00:00.000Z` : null,
    };
    const done = { onSuccess: () => (toast(bus ? 'Bus updated' : 'Bus added'), onClose()) };
    if (bus) {
      const changes: BusChanges = { ...values };
      if (form.status !== bus.status && form.status !== 'IN_MAINTENANCE') changes.status = form.status;
      update.mutate({ id: bus.id, changes }, done);
    } else add.mutate({ ...values, plateNumber: form.plateNumber } satisfies NewBus, done);
  };

  return createPortal(
    <div role="dialog" aria-modal="true" aria-labelledby="bus-title" className="tp-fade fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4" onClick={onClose}>
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="tp-pop dark-pop flex w-full max-w-[520px] flex-col gap-4 rounded-[22px] bg-surface p-6 shadow-[0_24px_60px_rgba(14,23,38,0.25)]"
      >
        <h2 id="bus-title" className="text-[22px] font-extrabold tracking-[-0.4px] text-ink">
          {bus ? `Edit ${bus.plateNumber}` : 'Add a bus'}
        </h2>
        {!bus && <TextField label="Plate number" placeholder="CE 482 AB" required autoFocus {...field('plateNumber')} />}
        <TextField label="Model" placeholder="Mercedes Tourismo" required {...field('model')} />
        <div className="grid grid-cols-2 gap-3">
          <TextField label="Seats" type="number" min={10} max={90} required {...field('capacity')} />
          <SelectField label="Class" {...field('busClass')}>
            <option value="CLASSIC">Classic</option>
            <option value="VIP">VIP</option>
          </SelectField>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <TextField label="Odometer (km)" type="number" min={bus?.odometerKm ?? 0} required hint={bus ? 'It can only go up' : undefined} {...field('odometerKm')} />
          <TextField label="Next service" type="date" {...field('nextServiceDue')} />
        </div>
        {bus &&
          (bus.status === 'IN_MAINTENANCE' ? (
            <p className="rounded-[14px] bg-warning-tint px-3 py-2.5 text-[13px] text-warning">This bus is in maintenance. It becomes active again when its maintenance is completed.</p>
          ) : (
            <SelectField label="Status" {...field('status')} hint="Out of service: the bus is no longer used. Move its upcoming trips to another bus first.">
              <option value="ACTIVE">Active</option>
              <option value="OUT_OF_SERVICE">Out of service</option>
            </SelectField>
          ))}
        {/* Field errors show under their input; any other refusal (plate taken, trips waiting...) shows here */}
        <FormError message={save.error && !(save.error instanceof ApiError && save.error.details) ? errorMessage(save.error) : null} />
        <div className="flex justify-end gap-2.5">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={save.isPending}>
            {bus ? 'Save' : 'Add bus'}
          </Button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
