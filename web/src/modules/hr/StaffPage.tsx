import { useState, type FormEvent } from 'react';
import type { Me, PendingInviteRow, Role } from '@contracts/api-types';
import { PageHeader } from '../../app/AppLayout';
import { ROLE_LABEL } from '../../app/nav';
import { isSetup } from '../../app/guards';
import { Button } from '../../components/ui/Button';
import { Badge, Card, EmptyState, ErrorState, SkeletonRows } from '../../components/ui/Feedback';
import { FormError, SelectField, TextField } from '../../components/ui/Field';
import { FilterTabs, Pager, SearchBox, useUrlFilters } from '../../components/ui/ListTools';
import { useToast } from '../../components/ui/Toast';
import { errorMessage, fieldError } from '../../lib/api';
import { ago, initials, phone } from '../../lib/format';
import { useBranches } from '../agencies/agencies.api';
import { useCancelInvite, useCreateInvite, useEmployees, useInvites, useResendInvite } from './hr.api';

// Staff of the agency, and the people invited. Accounts only come from an invite: the person chooses their own
// password from the email. While the agency waits for verification, invites are prepared and sent on approval.
const ROLES: Role[] = ['COUNTER_AGENT', 'BRANCH_MANAGER', 'DRIVER', 'COURIER', 'FLEET_MANAGER', 'HR_OFFICER', 'ACCOUNTANT'];

export function StaffPage({ me }: { me: Me }) {
  const f = useUrlFilters();
  const view = f.get('view') === 'invited' ? 'invited' : 'team';
  const canInvite = me.role === 'AGENCY_OWNER' || me.role === 'HR_OFFICER';
  const invites = useInvites(canInvite);
  const waiting = invites.data?.length ?? 0;

  return (
    <>
      <PageHeader
        title="Staff"
        subtitle={isSetup(me) ? 'Prepare your team now: the invitations are emailed as soon as TransitPro verifies your agency.' : 'Everyone who works in your agency. Invite someone: they choose their own password.'}
      />
      <div className="flex flex-wrap items-start gap-4">
        <Card padded={false} className="min-w-0 flex-[3_1_520px]">
          <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
            <FilterTabs
              label="View"
              tabs={[{ label: 'Team' }, ...(canInvite ? [{ label: waiting ? `Invited (${waiting})` : 'Invited', value: 'invited' as const }] : [])]}
              value={view === 'invited' ? 'invited' : undefined}
              onChange={(v) => f.set({ view: v })}
            />
          </div>
          {view === 'invited' ? <InvitedList /> : <TeamList />}
        </Card>
        {canInvite && <InviteForm setup={isSetup(me)} />}
      </div>
    </>
  );
}

function TeamList() {
  const f = useUrlFilters();
  const role = f.get('role') as Role | undefined;
  const q = f.get('q');
  const list = useEmployees({ role, q, page: f.page });
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 px-4 pt-4">
        <SelectField label="Role" className="w-[200px]" value={role ?? ''} onChange={(e) => f.set({ role: e.target.value || undefined })}>
          <option value="">Every role</option>
          {['AGENCY_OWNER' as Role, ...ROLES].map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </SelectField>
        <SearchBox value={q} onSearch={(v) => f.set({ q: v })} placeholder="Name, email or phone" />
      </div>
      {list.isPending ? (
        <SkeletonRows rows={5} cols={4} />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => list.refetch()} />
      ) : list.data.items.length === 0 ? (
        <EmptyState icon="users" title={q || role ? 'Nobody matches' : 'Only you for now'} text="Invite your staff with the form: they appear here once they accept." />
      ) : (
        <div className={`mt-2 overflow-x-auto transition-opacity ${list.isPlaceholderData ? 'opacity-60' : ''}`}>
          <table className="w-full min-w-[620px] text-sm">
            <thead>
              <tr className="text-left text-xs font-bold uppercase tracking-[0.5px] text-muted">
                <th className="px-4 py-3">Person</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Branch</th>
                <th className="px-4 py-3">Phone</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line border-t border-line">
              {list.data.items.map((e) => (
                <tr key={e.id} className={e.active ? '' : 'opacity-60'}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-tint text-[12px] font-extrabold text-primary-dark">{initials(e.fullName)}</span>
                      <span className="min-w-0">
                        <span className="block font-bold text-ink">{e.fullName}</span>
                        <span className="block truncate text-xs text-muted">{e.email}</span>
                      </span>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Badge tone={e.role === 'AGENCY_OWNER' ? 'blue' : 'grey'}>{ROLE_LABEL[e.role]}</Badge>
                    {!e.active && <span className="ml-2 text-xs text-muted">Deactivated</span>}
                  </td>
                  <td className="px-4 py-3 text-body">{e.branchName ?? 'All branches'}</td>
                  <td className="px-4 py-3 text-body">{phone(e.phone)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {list.data && <Pager page={f.page} total={list.data.total} limit={list.data.limit} noun="people" onPage={(p) => f.set({ page: String(p) })} />}
    </>
  );
}

const STATUS: Record<PendingInviteRow['status'], { label: string; tone: 'amber' | 'blue' | 'red' }> = {
  WAITING_APPROVAL: { label: 'Sent on approval', tone: 'amber' },
  SENT: { label: 'Email sent', tone: 'blue' },
  EXPIRED: { label: 'Link expired', tone: 'red' },
};

function InvitedList() {
  const list = useInvites();
  const resend = useResendInvite();
  const cancel = useCancelInvite();
  const toast = useToast();
  if (list.isPending) return <SkeletonRows rows={3} cols={3} />;
  if (list.isError) return <ErrorState error={list.error} onRetry={() => list.refetch()} />;
  if (list.data.length === 0) return <EmptyState icon="send" title="No invitation waiting" text="People you invite appear here until they choose their password." />;
  return (
    <ul className="divide-y divide-line">
      {list.data.map((i) => (
        <li key={i.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
          <span className="min-w-0 flex-[1_1_220px]">
            <span className="block text-sm font-bold text-ink">{i.fullName}</span>
            <span className="block truncate text-[13px] text-muted">
              {ROLE_LABEL[i.role]} · {i.branchName ?? 'All branches'} · {i.email}
            </span>
          </span>
          <span className="flex flex-col items-end gap-1">
            <Badge tone={STATUS[i.status].tone}>{STATUS[i.status].label}</Badge>
            <span className="text-xs text-muted">{i.sentAt ? `Sent ${ago(i.sentAt)}` : `Added ${ago(i.createdAt)}`}</span>
          </span>
          <span className="flex gap-2">
            {i.status !== 'WAITING_APPROVAL' && (
              <Button variant="secondary" icon="refresh" loading={resend.isPending && resend.variables === i.id} onClick={() => resend.mutate(i.id, { onSuccess: () => toast(`New link sent to ${i.email}`), onError: (e) => toast(errorMessage(e), 'error') })}>
                Resend
              </Button>
            )}
            <Button variant="ghost" icon="x" loading={cancel.isPending && cancel.variables === i.id} onClick={() => cancel.mutate(i.id, { onSuccess: () => toast(`Invitation of ${i.fullName} cancelled`) })}>
              Cancel
            </Button>
          </span>
        </li>
      ))}
    </ul>
  );
}

const EMPTY = { fullName: '', email: '', phone: '', role: 'COUNTER_AGENT' as Role, branchId: '' };

function InviteForm({ setup }: { setup: boolean }) {
  const branches = useBranches();
  const create = useCreateInvite();
  const toast = useToast();
  const [f, setF] = useState(EMPTY);
  const err = (k: string) => fieldError(create.error, k);

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate(
      { ...f, branchId: f.branchId || undefined },
      {
        onSuccess: (i) => {
          toast(i.status === 'WAITING_APPROVAL' ? `${i.fullName} added: the email leaves when your agency is verified` : `Invitation sent to ${i.email}`);
          setF({ ...EMPTY, role: f.role, branchId: f.branchId });
        },
      },
    );
  }

  return (
    <Card title="Invite a staff member" subtitle={setup ? 'Saved now, emailed when TransitPro verifies your agency.' : 'They get an email to choose their password.'} className="min-w-0 flex-[2_1_300px]">
      <form onSubmit={submit} noValidate className="flex flex-col gap-3.5">
        <TextField label="Full name" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} error={err('fullName')} />
        <TextField label="Email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} error={err('email')} />
        <TextField label="Phone" type="tel" placeholder="6 77 12 34 56" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} error={err('phone')} />
        <SelectField label="Role" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })} error={err('role')}>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Branch"
          value={f.branchId}
          onChange={(e) => setF({ ...f, branchId: e.target.value })}
          error={err('branchId')}
          hint={branches.data?.length === 0 ? 'Add your branches first (Branches page)' : undefined}
        >
          <option value="">All branches</option>
          {branches.data?.map((b) => (
            <option key={b.id} value={b.id}>
              {b.city} · {b.name}
            </option>
          ))}
        </SelectField>
        <FormError message={create.isError && !['fullName', 'email', 'phone', 'role', 'branchId'].some(err) ? errorMessage(create.error) : null} />
        <Button type="submit" icon="send" loading={create.isPending} disabled={f.fullName.trim().length < 2 || !f.email.includes('@') || f.phone.trim().length < 9}>
          {setup ? 'Add to my team' : 'Send the invitation'}
        </Button>
      </form>
    </Card>
  );
}
