import { useState } from 'react';
import type { RemittanceRow } from '@contracts/api-types';
import { Button } from '../../components/ui/Button';
import { Badge, ErrorState, Panel, Skeleton } from '../../components/ui/Feedback';
import { FormError, TextField } from '../../components/ui/Field';
import { useToast } from '../../components/ui/Toast';
import { errorMessage } from '../../lib/api';
import { initials } from '../../lib/format';
import { useCloseDay, useRemittances } from './finance.api';
import { amount } from './finance-ui';

// "Cash to hand in today": cash taken by each person. The branch manager counts it and closes the day:
// SETTLED, or SHORT with a note. A closed day stays in the report as it is (the server refuses any change).
export function CashToHandIn({ canClose }: Readonly<{ canClose: boolean }>) {
  const days = useRemittances();
  const [selected, setSelected] = useState<string | null>(null);
  if (days.isPending) return <Skeleton className="h-64 rounded-[22px]" />;
  if (days.isError) return <ErrorState error={days.error} onRetry={() => days.refetch()} />;
  const { rows, open, day } = days.data;
  const chosen = rows.find((r) => r.id === selected) ?? rows.find((r) => r.status === 'OPEN');
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      <Panel title="Cash to hand in today" label="Cash to hand in today">
        <p className="-mt-1 text-[13px] text-muted">Cash taken by each person (tickets, parcel fees, cash on delivery). The branch manager counts it and closes the day.</p>
        <span className="self-start">
          <Badge tone={open.amount ? 'amber' : 'green'}>{open.amount ? `${amount(open.amount)} FCFA open` : 'Everything handed in'}</Badge>
        </span>
        {rows.length === 0 ? (
          <p className="py-6 text-center text-[13px] text-muted">Nobody took cash today.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-bold text-muted">
                <th className="py-2">Person</th>
                <th className="py-2 text-right">Due</th>
                <th className="py-2 text-right">Handed in</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line border-t border-line">
              {rows.map((r) => (
                <Row key={r.id} r={r} today={day} selected={r.id === chosen?.id} onSelect={() => setSelected(r.id)} />
              ))}
            </tbody>
          </table>
        )}
      </Panel>
      {chosen && (canClose && chosen.status === 'OPEN' ? <CloseDay key={chosen.id} r={chosen} /> : <Closed r={chosen} />)}
    </div>
  );
}

// `today` is the day the server answered for (Cameroon time), not the computer's date
function Row({ r, today, selected, onSelect }: Readonly<{ r: RemittanceRow; today: string; selected: boolean; onSelect: () => void }>) {
  const what = r.breakdown.cashOnDelivery && !r.breakdown.parcelFees && !r.breakdown.tickets ? 'cash on delivery' : r.branchName;
  return (
    <tr data-selected={selected || undefined} className={selected ? 'bg-primary-tint/50' : 'hover:bg-soft'}>
      <td className="py-2.5">
        <button type="button" onClick={onSelect} className="flex items-center gap-3 text-left">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-tint text-xs font-extrabold text-primary-dark">{initials(r.employeeName)}</span>
          <span>
            <span className="block font-bold text-ink">{r.employeeName}</span>
            <span className="block text-xs text-muted">
              {r.jobTitle} · {what}
              {r.day !== today && r.status === 'OPEN' && <span className="text-danger"> · open since {r.day}</span>}
            </span>
          </span>
        </button>
      </td>
      <td className="py-2.5 text-right font-bold tabular-nums text-ink">{amount(r.amountDue)}</td>
      <td className="py-2.5 text-right tabular-nums">
        {r.status === 'OPEN' ? <span className="text-muted">—</span> : <span className={r.status === 'SHORT' ? 'font-bold text-danger' : 'text-ink'}>{amount(r.amountRemitted)}</span>}
      </td>
    </tr>
  );
}

function Tile({ label, value }: Readonly<{ label: string; value: number }>) {
  return (
    <div className="rounded-[14px] bg-soft px-3 py-2.5">
      <span className="block text-xs text-muted">{label}</span>
      <span className="block text-[15px] font-bold tabular-nums text-ink">{amount(value)}</span>
    </div>
  );
}

function Tiles({ r }: Readonly<{ r: RemittanceRow }>) {
  const parts: [string, number][] = [
    ['Tickets in cash', r.breakdown.tickets],
    ['Parcel fees', r.breakdown.parcelFees],
    ['Cash on delivery', r.breakdown.cashOnDelivery],
  ];
  const shown = parts.filter(([, v]) => v !== 0).slice(0, 2);
  return (
    <div className="grid grid-cols-3 gap-2">
      {shown.map(([k, v]) => (
        <Tile key={k} label={k} value={v} />
      ))}
      <Tile label="Due" value={r.amountDue} />
    </div>
  );
}

function CloseDay({ r }: Readonly<{ r: RemittanceRow }>) {
  const toast = useToast();
  const close = useCloseDay();
  const [counted, setCounted] = useState(String(r.amountDue));
  const [note, setNote] = useState('');
  const value = Number(counted.replace(/\D/g, '') || 0);
  const short = r.amountDue - value;
  const submit = () =>
    close.mutate(
      { id: r.id, amountCounted: value, note: note.trim() || undefined },
      { onSuccess: (x) => toast(x.status === 'SHORT' ? `${x.employeeName}: closed as SHORT` : `${x.employeeName}: closed, settled`) },
    );
  return (
    <Panel title={`Close the day · ${r.employeeName}`} label="Close the day">
      <Tiles r={r} />
      <TextField label="Cash counted" inputMode="numeric" value={counted} onChange={(e) => setCounted(e.target.value)} />
      {short > 0 && (
        <p className="rounded-[14px] bg-danger-tint px-3 py-2.5 text-[13px] text-danger">
          <b>{amount(short)} FCFA short.</b> The day closes as SHORT and stays in the report; the agency decides what to do.
        </p>
      )}
      <TextField label="Note" placeholder={short > 0 ? 'Why is the cash short?' : 'Optional'} value={note} onChange={(e) => setNote(e.target.value)} required={short > 0} />
      <FormError message={close.error ? errorMessage(close.error) : null} />
      <Button className="bg-inverse hover:bg-ink" onClick={submit} loading={close.isPending} disabled={short > 0 && note.trim().length < 3}>
        {short > 0 ? 'Close the day as short' : 'Close the day · settled'}
      </Button>
    </Panel>
  );
}

// A closed day, or an open one seen by someone who cannot close it
function Closed({ r }: Readonly<{ r: RemittanceRow }>) {
  const look = { OPEN: { text: 'Not handed in yet', tone: 'amber' }, SETTLED: { text: 'Settled', tone: 'green' }, SHORT: { text: 'Short', tone: 'red' } } as const;
  return (
    <Panel title={r.employeeName} label="Day of cash" actions={<Badge tone={look[r.status].tone}>{look[r.status].text}</Badge>}>
      <Tiles r={r} />
      {r.status !== 'OPEN' && (
        <p className="text-[13px] text-body">
          {amount(r.amountRemitted)} FCFA handed in{r.closedBy ? `, counted by ${r.closedBy}` : ''}.{r.note ? ` Note: ${r.note}` : ''}
        </p>
      )}
      {r.status === 'OPEN' && <p className="text-[13px] text-muted">The branch manager of {r.branchName} counts this cash and closes the day.</p>}
    </Panel>
  );
}
