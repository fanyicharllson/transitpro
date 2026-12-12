import type { FinancePeriod, FinanceSummary } from '@contracts/api-types';
import { Badge } from '../../components/ui/Feedback';
import { Icon, type IconName } from '../../components/ui/Icon';
import { PERIODS, short, signed } from './finance-ui';

type Tone = 'green' | 'red' | 'amber' | 'grey';

function Card({ icon, tile, label, value, chip }: Readonly<{ icon: IconName; tile: string; label: string; value: number; chip?: { text: string; tone: Tone } }>) {
  return (
    <section aria-label={label} className="flex flex-col gap-2.5 rounded-[22px] bg-surface px-5 py-4">
      <span className="flex items-center gap-2.5">
        <span className={`flex h-9 w-9 items-center justify-center rounded-full ${tile}`}>
          <Icon name={icon} size={17} />
        </span>
        <span className="text-sm font-bold text-ink">{label}</span>
      </span>
      <span className="text-[30px] font-extrabold leading-none tracking-[-0.5px] text-ink">
        {short(value)}
        <span className="ml-1.5 text-sm font-semibold tracking-normal text-muted">FCFA</span>
      </span>
      {chip && (
        <span className="self-start">
          <Badge tone={chip.tone}>{chip.text}</Badge>
        </span>
      )}
    </section>
  );
}

// Revenue · Expenses · Margin · TransitPro 10% · Cash to hand in (design: Web · Finance)
export function FinanceCards({ s, period }: Readonly<{ s: FinanceSummary; period: FinancePeriod }>) {
  const vs = PERIODS.find((p) => p.value === period)!.noun;
  const change = s.changeVsPreviousPercent;
  const costs = [s.expenses.fuel && `fuel ${short(s.expenses.fuel)}`, s.expenses.maintenance && `repairs ${short(s.expenses.maintenance)}`].filter(Boolean).join(' · ');
  const people = s.cashToHandIn.people;
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 2xl:grid-cols-5">
      <Card icon="chart" tile="bg-primary-tint text-primary-dark" label="Revenue" value={s.revenue} chip={change === null ? undefined : { text: `${signed(change)} vs ${vs}`, tone: change >= 0 ? 'green' : 'red' }} />
      <Card icon="fuel" tile="bg-danger-tint text-danger" label="Expenses" value={s.expenses.total} chip={costs ? { text: costs, tone: 'grey' } : undefined} />
      <Card
        icon="wallet"
        tile="bg-success-tint text-success"
        label="Margin"
        value={s.margin}
        chip={s.marginPercent === null ? undefined : { text: `${s.marginPercent}% of revenue`, tone: s.marginPercent >= 0 ? 'green' : 'red' }}
      />
      <Card icon="ticket" tile="bg-violet-tint text-violet" label="TransitPro 10%" value={s.platformFees} chip={{ text: 'on every sale', tone: 'grey' }} />
      <Card
        icon="clock"
        tile="bg-warning-tint text-warning"
        label="Cash to hand in"
        value={s.cashToHandIn.amount}
        chip={people ? { text: `${people} ${people === 1 ? 'person' : 'people'} still open`, tone: 'amber' } : { text: 'all handed in', tone: 'green' }}
      />
    </div>
  );
}
