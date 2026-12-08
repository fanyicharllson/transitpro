import type { FinancePeriod, FinanceSummary } from '@contracts/api-types';
import { ErrorState, Panel, Skeleton } from '../../components/ui/Feedback';
import { useRevenue } from './finance.api';
import { PERIODS, short, signed } from './finance-ui';

const CHART_H = 170;

// "Revenue this week": tickets and parcels stacked, expenses in red next to them (one column per day)
export function RevenueChart({ period, s }: Readonly<{ period: FinancePeriod; s: FinanceSummary }>) {
  const days = useRevenue(period === 'today' ? 'week' : period, 'day');
  const title = { today: 'Revenue this week', week: 'Revenue this week', month: 'Revenue this month' }[period];
  return (
    <Panel title={title} label={title}>
      <p className="-mt-2 text-sm text-muted">
        <b className="text-[22px] font-extrabold text-ink">{short(s.revenue)}</b> FCFA
        {s.changeVsPreviousPercent !== null && ` · ${signed(s.changeVsPreviousPercent)} vs ${PERIODS.find((p) => p.value === period)!.noun}`}
      </p>
      <div className="flex flex-wrap gap-4 text-[13px] text-body">
        <Dot className="bg-primary" label="Tickets" />
        <Dot className="bg-accent" label="Parcels" />
        <Dot className="bg-danger-solid" label="Expenses" />
      </div>
      {days.isPending && <Skeleton className="h-[190px] rounded-[14px]" />}
      {days.isError && <ErrorState error={days.error} onRetry={() => days.refetch()} />}
      {days.data && <Bars rows={days.data.rows} />}
    </Panel>
  );
}

const Dot = ({ className, label }: { className: string; label: string }) => (
  <span className="flex items-center gap-1.5">
    <span className={`h-2.5 w-2.5 rounded-full ${className}`} /> {label}
  </span>
);

function Bars({ rows }: Readonly<{ rows: { key: string; label: string; ticketRevenue: number; parcelRevenue: number; costs: number }[] }>) {
  const max = Math.max(1, ...rows.map((r) => Math.max(r.ticketRevenue + r.parcelRevenue, r.costs)));
  const h = (v: number) => (v > 0 ? Math.max(4, Math.round((v / max) * (CHART_H - 24))) : 0);
  const dense = rows.length > 10;
  return (
    <div role="img" aria-label="Revenue and expenses per day" className="flex items-end gap-2" style={{ height: CHART_H }}>
      {rows.map((r, i) => (
        <div key={r.key} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1.5">
          <div className="flex items-end gap-[3px]">
            <div className="flex flex-col gap-[3px]" title={`${r.label}: tickets ${short(r.ticketRevenue)}, parcels ${short(r.parcelRevenue)}`}>
              {r.parcelRevenue > 0 && <span className="tp-bar block w-[14px] rounded-md bg-accent sm:w-[22px]" style={{ height: h(r.parcelRevenue), animationDelay: `${i * 30}ms` }} />}
              {r.ticketRevenue > 0 && <span className="tp-bar block w-[14px] rounded-md bg-primary sm:w-[22px]" style={{ height: h(r.ticketRevenue), animationDelay: `${i * 30}ms` }} />}
            </div>
            {r.costs > 0 && <span title={`${r.label}: expenses ${short(r.costs)}`} className="tp-bar block w-[7px] rounded-md bg-danger-solid sm:w-[10px]" style={{ height: h(r.costs), animationDelay: `${i * 30}ms` }} />}
          </div>
          <span className="text-xs text-muted">{dense ? r.key.slice(8) : r.label}</span>
        </div>
      ))}
    </div>
  );
}

// "By route": revenue, and the margin left after the buses' fuel and repairs
export function ByRoute({ period }: Readonly<{ period: FinancePeriod }>) {
  const routes = useRevenue(period, 'route');
  const rows = routes.data?.rows.filter((r) => r.revenue > 0 || r.trips > 0) ?? [];
  const max = Math.max(1, ...rows.map((r) => r.revenue));
  return (
    <Panel title="By route" label="By route" actions={<span className="text-xs text-muted">revenue · margin after fuel and repairs</span>}>
      {routes.isPending && <Skeleton className="h-40 rounded-[14px]" />}
      {routes.isError && <ErrorState error={routes.error} onRetry={() => routes.refetch()} />}
      {routes.data && rows.length === 0 && <p className="text-[13px] text-muted">No sale on a route in this period yet.</p>}
      <ul className="flex flex-col gap-3.5">
        {rows.map((r) => (
          <li key={r.key}>
            <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
              <span className="font-bold text-ink">{r.label}</span>
              <span className="shrink-0 font-bold text-ink">
                {short(r.revenue)}
                {r.marginPercent !== null && <span className={r.marginPercent < 30 ? 'text-danger' : 'text-success'}> · {r.marginPercent}%</span>}
              </span>
            </div>
            <div className="h-2 rounded-full bg-chip">
              <div className="h-2 rounded-full bg-primary" style={{ width: `${Math.round((r.revenue / max) * 100)}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
