import { useState } from 'react';
import { PageHeader } from '../../app/AppLayout';
import { Panel } from '../../components/ui/Feedback';
import { SelectField } from '../../components/ui/Field';
import { Icon, type IconName } from '../../components/ui/Icon';
import { useUrlFilters } from '../../components/ui/ListTools';
import { useBranches } from '../agencies/agencies.api';

// Web · Reports (design canvas, page "Web dashboard"): one PDF a month, made by the server from what is
// already recorded (GET /finance/reports/:kind). The preview is the real PDF, shown by the browser.

type Kind = 'monthly' | 'cash' | 'buses' | 'parcels' | 'staff';

const REPORTS: { kind: Kind; title: string; text: string; icon: IconName; tile: string }[] = [
  { kind: 'monthly', title: 'Monthly report', text: 'Revenue, costs, parcels, cash: the full month', icon: 'chart', tile: 'bg-primary-tint text-primary-dark' },
  { kind: 'cash', title: 'Cash handed in', text: 'Every day closed, short or settled, per person', icon: 'wallet', tile: 'bg-warning-tint text-warning' },
  { kind: 'buses', title: 'Buses', text: 'Fuel, repairs and revenue per bus', icon: 'bus', tile: 'bg-success-tint text-success' },
  { kind: 'parcels', title: 'Parcels and claims', text: 'Delivered, refused, on hold, claims', icon: 'box', tile: 'bg-violet-tint text-violet' },
  { kind: 'staff', title: 'Staff', text: 'Trips driven, deliveries, cash shortfalls', icon: 'users', tile: 'bg-chip text-body' },
];

// The last 12 months, newest first, as "2026-11" (Cameroon time)
function months(): { value: string; label: string }[] {
  const now = new Date(Date.now() + 3_600_000);
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    return { value: d.toISOString().slice(0, 7), label: d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) };
  });
}

export function ReportsPage() {
  const { get, set } = useUrlFilters();
  const options = months();
  const month = get('month') ?? options[1].value; // last month: the first complete one
  const branchId = get('branch');
  const kind = (get('kind') as Kind | undefined) ?? 'monthly';
  const branches = useBranches();
  const [loaded, setLoaded] = useState('');
  const query = new URLSearchParams({ month, ...(branchId ? { branchId } : {}) });
  const url = `/api/v1/finance/reports/${kind}?${query}`;

  return (
    <>
      <PageHeader title="Reports" subtitle="One PDF a month for the owner, the accountant and the tax office. Built from what is already recorded." />
      <div className="grid items-start gap-4 xl:grid-cols-[380px_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          <Panel label="Choose a report">
            <div className="grid grid-cols-2 gap-3">
              <SelectField label="Month" value={month} onChange={(e) => set({ month: e.target.value, branch: branchId, kind })}>
                {options.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </SelectField>
              <SelectField label="Branch" value={branchId ?? ''} onChange={(e) => set({ month, branch: e.target.value || undefined, kind })}>
                <option value="">All branches</option>
                {branches.data?.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.city} · {b.name}
                  </option>
                ))}
              </SelectField>
            </div>
            <a href={`${url}&download=1`} className="flex h-11 items-center justify-center gap-2 rounded-full bg-primary px-[18px] text-sm font-bold text-white hover:bg-primary-hover hover:text-white">
              <Icon name="file" size={18} /> Download PDF
            </a>
          </Panel>
          <ul className="flex flex-col gap-2.5">
            {REPORTS.map((r) => (
              <li key={r.kind}>
                <button
                  type="button"
                  aria-pressed={r.kind === kind}
                  onClick={() => set({ month, branch: branchId, kind: r.kind })}
                  className={`flex w-full items-center gap-3 rounded-[22px] bg-surface px-4 py-3.5 text-left ${r.kind === kind ? 'ring-2 ring-primary' : 'hover:bg-soft'}`}
                >
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${r.tile}`}>
                    <Icon name={r.icon} size={18} />
                  </span>
                  <span>
                    <span className="block text-[15px] font-bold text-ink">{r.title}</span>
                    <span className="block text-[13px] text-muted">{r.text}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <Panel label="Sent by email">
            <h2 className="text-[15px] font-bold text-ink">Sent every 1st of the month</h2>
            <p className="text-[13px] text-muted">Coming next: the owner and the accountant will get the monthly PDF by email on the 1st. Until then, download it here.</p>
          </Panel>
        </div>
        <Panel label="Preview" className="min-h-[720px]">
          {loaded !== url && <p className="text-[13px] text-muted">Making the PDF on the server…</p>}
          <iframe key={url} title="Report preview" src={url} onLoad={() => setLoaded(url)} className="h-[860px] w-full rounded-[14px] border border-line bg-soft" />
        </Panel>
      </div>
    </>
  );
}
