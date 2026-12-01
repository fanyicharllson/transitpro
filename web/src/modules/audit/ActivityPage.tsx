import { PageHeader } from '../../app/AppLayout';
import { ROLE_LABEL } from '../../app/nav';
import { Badge, Card, EmptyState, ErrorState, SkeletonRows } from '../../components/ui/Feedback';
import { FilterTabs, Pager, SearchBox, useUrlFilters } from '../../components/ui/ListTools';
import { dateTime } from '../../lib/format';
import { useAudit } from './audit.api';

const TABS = [
  { label: 'All' },
  { label: 'Sign-in', value: 'auth' },
  { label: 'Agency', value: 'agency' },
  { label: 'Parcels', value: 'parcel' },
  { label: 'Money', value: 'payout' },
];

// "agency.payout_account" → "Agency: payout account"
function title(action: string): string {
  const [area, what = ''] = action.split('.');
  const text = `${area}: ${what.replace(/_/g, ' ')}`;
  return text[0].toUpperCase() + text.slice(1);
}
const RED = ['auth.login_failed', 'agency.suspend', 'agency.reject', 'parcel.refuse'];

// Audit log: who did what, when and from where. Nobody can change it, not even the TransitPro team.
export function ActivityPage({ admin = false }: { admin?: boolean }) {
  const f = useUrlFilters();
  const action = f.get('action');
  const q = f.get('q');
  const list = useAudit(admin, { action, q, page: f.page });

  return (
    <>
      <PageHeader title="Activity log" subtitle={admin ? 'Sensitive actions on the whole platform. Lines can never be changed or deleted.' : 'Sensitive actions in your agency. Lines can never be changed or deleted.'} />
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
          <FilterTabs label="Kind" tabs={TABS} value={action} onChange={(v) => f.set({ action: v })} />
          <SearchBox value={q} onSearch={(v) => f.set({ q: v })} placeholder="Person, record or address" />
        </div>
        {list.isPending ? (
          <SkeletonRows rows={8} cols={4} />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : list.data.items.length === 0 ? (
          <EmptyState icon="shield" title="Nothing here yet" text="Sign-ins, approvals, payouts and parcel handovers appear here." />
        ) : (
          <div className={`overflow-x-auto transition-opacity ${list.isPlaceholderData ? 'opacity-60' : ''}`}>
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="text-left text-xs font-bold uppercase tracking-[0.5px] text-muted">
                  <th className="px-4 py-3">When</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Who</th>
                  <th className="px-4 py-3">Detail</th>
                  <th className="px-4 py-3">Address</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line border-t border-line">
                {list.data.items.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap px-4 py-3 text-muted">{dateTime(r.at)}</td>
                    <td className="px-4 py-3">
                      <Badge tone={RED.includes(r.action) ? 'red' : 'grey'}>{title(r.action)}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      <span className="block font-semibold text-ink">{r.actorName ?? 'Unknown'}</span>
                      {r.actorRole && <span className="block text-xs text-muted">{ROLE_LABEL[r.actorRole]}</span>}
                    </td>
                    <td className="max-w-[320px] truncate px-4 py-3 text-body">{r.detail ?? r.entityId ?? ''}</td>
                    <td className="px-4 py-3 font-mono text-xs text-muted">{r.ip}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && <Pager page={f.page} total={list.data.total} limit={list.data.limit} noun="lines" onPage={(p) => f.set({ page: String(p) })} />}
      </Card>
    </>
  );
}
