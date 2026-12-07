import { useState } from 'react';
import type { BusClass, BusRow } from '@contracts/api-types';
import { FormError, SelectField, TextArea, TextField } from '../../components/ui/Field';
import { useToast } from '../../components/ui/Toast';
import { ApiError, errorMessage, fieldError } from '../../lib/api';
import { useAddBus, useBuses, useOpenMaintenance, useRecordFuel, useUpdateBus, type BusChanges, type NewMaintenance } from './fleet.api';
import { FleetDialog, dateInput, fromDateInput } from './fleet-ui';

// Field errors show under their input; any other refusal (plate taken, trips waiting...) shows above the buttons
const generalError = (error: unknown) => (error && !(error instanceof ApiError && error.details) ? errorMessage(error) : null);

// Every bus of the agency, for the "which bus?" lists
function useAllBuses() {
  return useBuses({ page: 1, limit: 100 }).data?.items ?? [];
}

function BusSelect({ value, onChange, buses, error }: Readonly<{ value: string; onChange: (id: string) => void; buses: BusRow[]; error?: string }>) {
  return (
    <SelectField label="Bus" value={value} onChange={(e) => onChange(e.target.value)} error={error} required>
      <option value="">Choose a bus</option>
      {buses.map((b) => (
        <option key={b.id} value={b.id}>
          {b.plateNumber} · {b.model}
        </option>
      ))}
    </SelectField>
  );
}

// Add a bus (bus = null) or edit one
export function BusDialog({ bus, onClose }: Readonly<{ bus: BusRow | null; onClose: () => void }>) {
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
    nextServiceDue: dateInput(bus?.nextServiceDue),
    status: bus?.status ?? 'ACTIVE',
  });
  const field = (k: keyof typeof form) => ({
    value: form[k],
    onChange: (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value }),
    error: fieldError(save.error, k),
  });

  const submit = () => {
    const values = {
      model: form.model,
      capacity: Number(form.capacity),
      busClass: form.busClass,
      odometerKm: Number(form.odometerKm),
      nextServiceDue: fromDateInput(form.nextServiceDue),
    };
    const done = {
      onSuccess: () => {
        toast(bus ? 'Bus updated' : 'Bus added');
        onClose();
      },
    };
    if (!bus) return add.mutate({ ...values, plateNumber: form.plateNumber }, done);
    const changes: BusChanges = { ...values };
    if (form.status !== bus.status && form.status !== 'IN_MAINTENANCE') changes.status = form.status;
    update.mutate({ id: bus.id, changes }, done);
  };

  return (
    <FleetDialog title={bus ? `Edit ${bus.plateNumber}` : 'Add a bus'} submitLabel={bus ? 'Save' : 'Add bus'} pending={save.isPending} onSubmit={submit} onClose={onClose}>
      {!bus && <TextField label="Plate number" placeholder="CE 482 AB" required autoFocus {...field('plateNumber')} />}
      <TextField label="Model" placeholder="Toyota Coaster" required {...field('model')} />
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
      {bus?.status === 'IN_MAINTENANCE' && (
        <p className="rounded-[14px] bg-warning-tint px-3 py-2.5 text-[13px] text-warning">This bus is in maintenance. It becomes active again when its maintenance is completed.</p>
      )}
      {bus && bus.status !== 'IN_MAINTENANCE' && (
        <SelectField label="Status" {...field('status')} hint="Out of service: the bus is no longer used. Move its upcoming trips to another bus first.">
          <option value="ACTIVE">Active</option>
          <option value="OUT_OF_SERVICE">Out of service</option>
        </SelectField>
      )}
      <FormError message={generalError(save.error)} />
    </FleetDialog>
  );
}

const TYPES: { value: NewMaintenance['type']; label: string }[] = [
  { value: 'REPAIR', label: 'Repair' },
  { value: 'SCHEDULED_SERVICE', label: 'Scheduled service' },
  { value: 'INSPECTION', label: 'Inspection (visite technique)' },
];

// Open maintenance: the bus goes into maintenance and its upcoming trips stop selling
export function MaintenanceDialog({ busId, onClose }: Readonly<{ busId?: string; onClose: () => void }>) {
  const toast = useToast();
  const open = useOpenMaintenance();
  const buses = useAllBuses().filter((b) => b.status !== 'IN_MAINTENANCE');
  const [form, setForm] = useState({ busId: busId ?? '', type: 'REPAIR' as NewMaintenance['type'], description: '', cost: '' });
  const submit = () =>
    open.mutate(
      { busId: form.busId, type: form.type, description: form.description, cost: Number(form.cost || 0) },
      {
        onSuccess: (r) => {
          toast(r.tripsBlocked ? `${r.busPlate} in maintenance: ${r.tripsBlocked} trips taken off sale` : `${r.busPlate} in maintenance`);
          onClose();
        },
      },
    );
  return (
    <FleetDialog title="Open maintenance" submitLabel="Open maintenance" pending={open.isPending} onSubmit={submit} onClose={onClose}>
      <BusSelect value={form.busId} onChange={(id) => setForm({ ...form, busId: id })} buses={buses} error={fieldError(open.error, 'busId')} />
      <SelectField label="Type" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as NewMaintenance['type'] })}>
        {TYPES.map((t) => (
          <option key={t.value} value={t.value}>
            {t.label}
          </option>
        ))}
      </SelectField>
      <TextArea
        label="What is done"
        placeholder="Front brakes worn, pads and discs replaced"
        required
        value={form.description}
        onChange={(e) => setForm({ ...form, description: e.target.value })}
        error={fieldError(open.error, 'description')}
      />
      <TextField
        label="Cost (FCFA)"
        type="number"
        min={0}
        step={1}
        value={form.cost}
        onChange={(e) => setForm({ ...form, cost: e.target.value })}
        hint="Sent to Finance as an expense. Leave empty if not known yet."
        error={fieldError(open.error, 'cost')}
      />
      <p className="rounded-[14px] bg-warning-tint px-3 py-2.5 text-[13px] text-warning">The bus cannot be put on trips until the maintenance is completed: its upcoming trips stop selling.</p>
      <FormError message={generalError(open.error)} />
    </FleetDialog>
  );
}

// Record a fuel fill (full tank): the cost goes to Finance, the odometer moves
export function FuelDialog({ busId, onClose }: Readonly<{ busId?: string; onClose: () => void }>) {
  const toast = useToast();
  const record = useRecordFuel();
  const buses = useAllBuses();
  const [form, setForm] = useState({ busId: busId ?? '', liters: '', cost: '', odometerKm: '' });
  const bus = buses.find((b) => b.id === form.busId);
  const submit = () =>
    record.mutate(
      { busId: form.busId, liters: Number(form.liters), cost: Number(form.cost), odometerKm: Number(form.odometerKm) },
      {
        onSuccess: (f) => {
          toast(`${f.liters} L recorded for ${f.busPlate}`);
          onClose();
        },
      },
    );
  return (
    <FleetDialog title="Record fuel" submitLabel="Record fuel" pending={record.isPending} onSubmit={submit} onClose={onClose}>
      <BusSelect value={form.busId} onChange={(id) => setForm({ ...form, busId: id })} buses={buses} error={fieldError(record.error, 'busId')} />
      <div className="grid grid-cols-2 gap-3">
        <TextField label="Litres" type="number" min={1} step="0.1" required value={form.liters} onChange={(e) => setForm({ ...form, liters: e.target.value })} error={fieldError(record.error, 'liters')} />
        <TextField label="Cost (FCFA)" type="number" min={1} step={1} required value={form.cost} onChange={(e) => setForm({ ...form, cost: e.target.value })} error={fieldError(record.error, 'cost')} />
      </div>
      <TextField
        label="Odometer (km)"
        type="number"
        min={bus?.odometerKm ?? 0}
        required
        value={form.odometerKm}
        onChange={(e) => setForm({ ...form, odometerKm: e.target.value })}
        hint={bus ? `Last known: ${bus.odometerKm.toLocaleString('en-US')} km. Fill the tank completely: the fuel use is computed from full tanks.` : 'Fill the tank completely: the fuel use is computed from full tanks.'}
        error={fieldError(record.error, 'odometerKm')}
      />
      <FormError message={generalError(record.error)} />
    </FleetDialog>
  );
}
