import { useState } from 'react';
import type { ExpenseCategory, ExpenseRow, FinancePeriod, PaymentRow } from '@contracts/api-types';
import { Badge, ErrorState, Panel, Skeleton } from '../../components/ui/Feedback';
import { FormError, TextField } from '../../components/ui/Field';
import { FormDialog } from '../../components/ui/FormDialog';
import { Icon } from '../../components/ui/Icon';
import { FilterTabs, Pager } from '../../components/ui/ListTools';
import { useToast } from '../../components/ui/Toast';
import { ApiError, errorMessage, fieldError } from '../../lib/api';
import { useExpenses, usePayments, useRecordExpense } from './finance.api';
import { CATEGORY, METHOD, PAYMENT_STATUS, PERIODS, amount, short, shortDay, time } from './finance-ui';

const SOURCE: Record<ExpenseRow['source'], string> = { FLEET: 'from Fleet', HR: 'from HR', FINANCE: '' };
const ROLE: Partial<Record<ExpenseRow['recordedByRole'], string>> = { DRIVER: 'driver', ACCOUNTANT: 'accountant', BRANCH_MANAGER: 'branch manager' };

// "Repair · CE 482 AB front brakes" / "Office · printer paper"
function expenseTitle(e: ExpenseRow) {
  if (e.source === 'FINANCE') return e.description;
  return [`${CATEGORY[e.category].label} ·`, e.busPlate, e.description].filter(Boolean).join(' ');
}

// "Jean Fotso (driver)"
function recordedBy(e: ExpenseRow) {
  const role = ROLE[e.recordedByRole];
  return role ? `${e.recordedBy} (${role})` : e.recordedBy;
}

export function ExpensesCard({ period }: Readonly<{ period: FinancePeriod }>) {
  const [category, setCategory] = useState<ExpenseCategory | undefined>();
  const [page, setPage] = useState(1);
  const list = useExpenses(period, category, page);
  const t = list.data?.totals;
  const tab = (c: ExpenseCategory | undefined, label: string) => {
    if (!t) return { value: c, label };
    return { value: c, label: `${label} · ${short(c ? t[c] : t.ALL)}` };
  };
  const noun = PERIODS.find((p) => p.value === period)!.label.toLowerCase();
  return (
    <Panel title="Expenses" label="Expenses" actions={t && <span className="text-sm font-bold text-ink">{short(t.ALL)} FCFA {noun}</span>}>
      <FilterTabs
        label="Category"
        tabs={[tab(undefined, 'All'), tab('FUEL', 'Fuel'), tab('MAINTENANCE', 'Repairs'), tab('SALARY', 'Salaries'), tab('OTHER', 'Other')]}
        value={category}
        onChange={(c) => {
          setCategory(c);
          setPage(1);
        }}
      />
      {list.isPending && <Skeleton className="h-48 rounded-[14px]" />}
      {list.isError && <ErrorState error={list.error} onRetry={() => list.refetch()} />}
      {list.data?.items.length === 0 && <p className="py-4 text-center text-[13px] text-muted">No expense in this period.</p>}
      <ul className="divide-y divide-line">
        {list.data?.items.map((e) => (
          <li key={e.id} className="flex items-center gap-3 py-2.5">
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${CATEGORY[e.category].tile}`}>
              <Icon name={CATEGORY[e.category].icon} size={17} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold text-ink">{expenseTitle(e)}</span>
              <span className="block truncate text-xs text-muted">
                {[shortDay(e.incurredAt), SOURCE[e.source], recordedBy(e)].filter(Boolean).join(' · ')}
              </span>
            </span>
            <span className="shrink-0 text-sm font-bold tabular-nums text-ink">{amount(e.amount)}</span>
          </li>
        ))}
      </ul>
      {list.data && <Pager page={page} total={list.data.total} limit={list.data.limit} noun="expenses" onPage={setPage} />}
    </Panel>
  );
}

const LATEST = 5;
const ALL = 50;

export function PaymentsCard() {
  const [all, setAll] = useState(false);
  const list = usePayments(all ? ALL : LATEST);
  return (
    <Panel
      title={all ? 'Payments' : 'Latest payments'}
      label="Payments"
      actions={
        <button type="button" onClick={() => setAll(!all)} className="text-sm font-bold text-primary">
          {all ? 'Latest only' : 'All payments'}
        </button>
      }
    >
      {list.isPending && <Skeleton className="h-48 rounded-[14px]" />}
      {list.isError && <ErrorState error={list.error} onRetry={() => list.refetch()} />}
      {list.data?.items.length === 0 && <p className="py-4 text-center text-[13px] text-muted">No payment yet.</p>}
      <ul className="divide-y divide-line">
        {list.data?.items.map((p) => (
          <PaymentLine key={p.id} p={p} />
        ))}
      </ul>
      {all && list.data && list.data.total > ALL && <p className="text-xs text-muted">The {ALL} newest of {list.data.total} payments.</p>}
    </Panel>
  );
}

function PaymentLine({ p }: Readonly<{ p: PaymentRow }>) {
  const status = PAYMENT_STATUS[p.status];
  return (
    <li className="flex items-center gap-3 py-2.5">
      <span className={`flex h-9 w-11 shrink-0 items-center justify-center rounded-xl text-[11px] font-extrabold ${METHOD[p.method].className}`}>{METHOD[p.method].badge}</span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-bold text-ink">{p.label}</span>
        <span className="block truncate text-xs text-muted">
          {time(p.at)} · {p.detail}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        <span className="text-sm font-bold tabular-nums text-ink">{amount(p.amount)}</span>
        <Badge tone={status.tone}>{status.label}</Badge>
      </span>
    </li>
  );
}

// Office, road toll... Fuel and repairs are recorded on the Fleet page, salaries by HR.
export function ExpenseDialog({ onClose }: Readonly<{ onClose: () => void }>) {
  const toast = useToast();
  const save = useRecordExpense();
  const [form, setForm] = useState({ amount: '', description: '', day: '' });
  const submit = () =>
    save.mutate(
      { amount: Number(form.amount), description: form.description, incurredAt: form.day ? `${form.day}T11:00:00.000Z` : undefined },
      {
        onSuccess: () => {
          toast('Expense recorded');
          onClose();
        },
      },
    );
  const general = save.error && !(save.error instanceof ApiError && save.error.details) ? errorMessage(save.error) : null;
  return (
    <FormDialog title="Record an expense" submitLabel="Record expense" pending={save.isPending} onSubmit={submit} onClose={onClose}>
      <TextField
        label="What for"
        placeholder="Road toll · Edéa"
        required
        autoFocus
        value={form.description}
        onChange={(e) => setForm({ ...form, description: e.target.value })}
        error={fieldError(save.error, 'description')}
      />
      <div className="grid grid-cols-2 gap-3">
        <TextField label="Amount (FCFA)" type="number" min={1} step={1} required value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} error={fieldError(save.error, 'amount')} />
        <TextField label="Day" type="date" value={form.day} onChange={(e) => setForm({ ...form, day: e.target.value })} hint="Today if empty" error={fieldError(save.error, 'incurredAt')} />
      </div>
      <p className="rounded-[14px] bg-soft px-3 py-2.5 text-[13px] text-body">Fuel and repairs are recorded on the Fleet page, salaries by HR: they arrive here by themselves.</p>
      <FormError message={general} />
    </FormDialog>
  );
}
