import { Link } from 'react-router';
import type { Me } from '@contracts/api-types';
import { Badge, Skeleton } from '../../components/ui/Feedback';
import { Icon, type IconName } from '../../components/ui/Icon';
import { AgencyFile, DOCS } from './PendingPage';
import { useBranches, useMyDocuments, useMyPayouts } from './agencies.api';

interface SetupStep {
  icon: IconName;
  title: string;
  text: string;
  done: boolean;
  to?: string; // none = not open yet
}

// Setup mode: what the owner of an agency that is not verified yet can prepare.
// The full dashboard opens by itself when the TransitPro team approves (live update).
export function SetupHomePage({ me }: { me: Me }) {
  const docs = useMyDocuments();
  const branches = useBranches();
  const payouts = useMyPayouts();
  const loading = docs.isPending || branches.isPending || payouts.isPending;

  const uploaded = docs.data?.length ?? 0;
  const branchCount = branches.data?.length ?? 0;
  const steps: SetupStep[] = [
    { icon: 'file', title: 'Legal documents', text: `${uploaded} of ${DOCS.length} uploaded`, done: uploaded === DOCS.length, to: '#documents' },
    { icon: 'building', title: 'Branches', text: branchCount ? `${branchCount} added` : 'Add the cities you work in', done: branchCount >= 2, to: '/branches' },
    { icon: 'wallet', title: 'Payout account', text: payouts.data?.account ? 'Set' : 'Where we send your money', done: !!payouts.data?.account, to: '/settings' },
    { icon: 'users', title: 'Staff', text: 'Invitations open after verification', done: false },
  ];
  const todo = steps.filter((s) => s.to);
  const done = todo.filter((s) => s.done).length;

  return (
    <AgencyFile me={me}>
      <section aria-label="Setup checklist" className="flex flex-col gap-3.5 rounded-[22px] bg-surface p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[19px] font-extrabold text-ink">Prepare your agency</h2>
          {!loading && (
            <Badge tone={done === todo.length ? 'green' : 'amber'}>
              {done} of {todo.length} done
            </Badge>
          )}
        </div>
        <ul className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-3">
          {steps.map((s) => (
            <li key={s.title}>{loading ? <Skeleton className="h-[76px] rounded-2xl" /> : <Step step={s} />}</li>
          ))}
        </ul>
      </section>
    </AgencyFile>
  );
}

function Step({ step: s }: { step: SetupStep }) {
  const body = (
    <>
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${s.done ? 'bg-success-tint text-success' : 'bg-chip text-body'}`}>
        <Icon name={s.done ? 'check' : s.icon} size={19} />
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-bold text-ink">{s.title}</span>
        <span className="block text-[13px] text-muted">{s.text}</span>
      </span>
    </>
  );
  const box = 'flex h-full items-center gap-3 rounded-2xl border border-line p-4';
  if (!s.to) return <div className={`${box} opacity-70`}>{body}</div>;
  if (s.to.startsWith('#')) return <a href={s.to} className={`${box} hover:bg-soft`}>{body}</a>;
  return <Link to={s.to} className={`${box} hover:bg-soft`}>{body}</Link>;
}
