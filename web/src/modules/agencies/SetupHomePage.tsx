import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';
import { Button } from '../../components/ui/Button';
import { useInvites } from '../hr/hr.api';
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
  const invites = useInvites();
  const loading = docs.isPending || branches.isPending || payouts.isPending || invites.isPending;
  const invited = invites.data?.length ?? 0;

  const uploaded = docs.data?.length ?? 0;
  const branchCount = branches.data?.length ?? 0;
  const steps: SetupStep[] = [
    { icon: 'file', title: 'Legal documents', text: `${uploaded} of ${DOCS.length} uploaded`, done: uploaded === DOCS.length, to: '#documents' },
    { icon: 'building', title: 'Branches', text: branchCount ? `${branchCount} added` : 'Add the cities you work in', done: branchCount >= 2, to: '/branches' },
    { icon: 'wallet', title: 'Payout account', text: payouts.data?.account ? 'Set' : 'Where we send your money', done: !!payouts.data?.account, to: '/settings' },
    { icon: 'users', title: 'Staff', text: invited ? `${invited} invited · emailed on approval` : 'Invite your team now', done: invited > 0, to: '/staff' },
  ];
  const todo = steps.filter((s) => s.to);
  const done = todo.filter((s) => s.done).length;

  return (
    <AgencyFile me={me}>
      <WelcomeGuide userId={me.id} />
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

// Shown once, right after registering: what the owner can do while the team checks the agency
const GUIDE: { icon: IconName; title: string; text: string }[] = [
  { icon: 'file', title: 'Upload your 5 documents', text: 'RCCM, NIU, the owner’s ID card and the transport licence. We check them within 48 hours.' },
  { icon: 'users', title: 'Add your branches and your staff', text: 'Invitations are saved now and emailed the moment your agency is verified.' },
  { icon: 'wallet', title: 'Set your payout account', text: 'The Mobile Money number where TransitPro sends your money.' },
];

function WelcomeGuide({ userId }: { userId: string }) {
  const key = `tp_setup_guide_${userId}`;
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(key) !== 'seen';
    } catch {
      return false;
    }
  });
  if (!open) return null;
  // Rendered on <body>: the page's fade-in animation would otherwise trap a fixed layer inside the page
  const close = () => {
    try {
      localStorage.setItem(key, 'seen');
    } catch {
      // private window: the guide simply shows again next time
    }
    setOpen(false);
  };
  return createPortal(
    <div role="dialog" aria-modal="true" aria-labelledby="guide-title" className="tp-fade fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4" onClick={close}>
      <div className="tp-pop dark-pop w-full max-w-[460px] rounded-[22px] bg-surface p-6 shadow-[0_24px_60px_rgba(14,23,38,0.25)]" onClick={(e) => e.stopPropagation()}>
        <span className="mb-3 inline-flex rounded-full bg-warning-tint px-2.5 py-1 text-xs font-bold text-warning">Waiting for verification</span>
        <h2 id="guide-title" className="text-[22px] font-extrabold tracking-[-0.4px] text-ink">Welcome! Prepare your agency while we check it</h2>
        <p className="mt-1.5 text-sm text-muted">Nothing is public yet. Everything you prepare goes live when TransitPro approves you.</p>
        <ol className="mt-5 flex flex-col gap-3.5">
          {GUIDE.map((g, i) => (
            <li key={g.title} className="flex gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-tint text-primary-dark">
                <Icon name={g.icon} size={18} />
              </span>
              <span>
                <span className="block text-sm font-bold text-ink">
                  {i + 1}. {g.title}
                </span>
                <span className="block text-[13px] text-muted">{g.text}</span>
              </span>
            </li>
          ))}
        </ol>
        <Button className="mt-6 w-full" onClick={close}>
          Got it
        </Button>
      </div>
    </div>,
    document.body,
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
