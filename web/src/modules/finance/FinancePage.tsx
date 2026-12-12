import { useState } from 'react';
import { Link } from 'react-router';
import type { FinancePeriod } from '@contracts/api-types';
import { PageHeader } from '../../app/AppLayout';
import { Button } from '../../components/ui/Button';
import { ErrorState, Skeleton } from '../../components/ui/Feedback';
import { FilterTabs, useUrlFilters } from '../../components/ui/ListTools';
import { useMe } from '../auth/auth.api';
import { CashToHandIn } from './CashToHandIn';
import { FinanceCards } from './FinanceCards';
import { ExpenseDialog, ExpensesCard, PaymentsCard } from './Lists';
import { ByRoute, RevenueChart } from './RevenueCharts';
import { useFinanceSummary } from './finance.api';
import { PERIODS, periodTitle } from './finance-ui';

// Web · Finance (design canvas, page "Web dashboard"): revenue, expenses, margin, TransitPro's share,
// the cash each person hands in (the branch manager closes the day), expenses and payments.
export function FinancePage() {
  const { get, set } = useUrlFilters();
  const period = (get('period') as FinancePeriod | undefined) ?? 'week';
  const summary = useFinanceSummary(period);
  const me = useMe().data;
  const canClose = me?.role === 'BRANCH_MANAGER'; // the server refuses anybody else, even the owner
  const [recording, setRecording] = useState(false);
  const s = summary.data;

  return (
    <>
      <PageHeader
        title="Finance"
        subtitle={s ? subtitle(period, s.from, s.to, s.cashToHandIn.people) : 'Revenue, expenses and the cash of the day.'}
        actions={
          <>
            <Link to="/reports" className="flex h-11 items-center rounded-full bg-surface px-[18px] text-sm font-bold text-ink hover:bg-soft hover:text-ink">
              Monthly report (PDF)
            </Link>
            <Button icon="plus" className="rounded-full" onClick={() => setRecording(true)}>
              Record expense
            </Button>
          </>
        }
      />
      <FilterTabs label="Period" tabs={PERIODS.map((p) => ({ value: p.value, label: p.label }))} value={period} onChange={(v) => set({ period: v ?? 'week' })} />

      {summary.isPending && <Skeleton className="h-[140px] rounded-[22px]" />}
      {summary.isError && <ErrorState error={summary.error} onRetry={() => summary.refetch()} />}
      {s && (
        <>
          <FinanceCards s={s} period={period} />
          <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_420px]">
            <RevenueChart period={period} s={s} />
            <ByRoute period={period} />
          </div>
        </>
      )}
      <CashToHandIn canClose={canClose} />
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <ExpensesCard period={period} />
        <PaymentsCard />
      </div>
      {recording && <ExpenseDialog onClose={() => setRecording(false)} />}
    </>
  );
}

// "Week of 7 to 13 December · 3 people still have cash to hand in"
function subtitle(period: FinancePeriod, from: string, to: string, people: number) {
  const who = people === 1 ? 'person still has' : 'people still have';
  const cash = people ? `${people} ${who} cash to hand in` : 'all cash handed in';
  return `${periodTitle(period, from, to)} · ${cash}`;
}
