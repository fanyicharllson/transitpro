import { useRef, useState, type FormEvent } from 'react';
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
import { readPeopleFile, templateCsv, type PersonRow } from './readPeopleFile';
import { useBulkInvite, useCancelInvite, useCreateInvite, useEmployees, useInvites, useResendInvite } from './hr.api';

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
        {canInvite && (
          <div className="flex min-w-0 flex-[2_1_300px] flex-col gap-4">
            <InviteForm setup={isSetup(me)} />
            <BulkInvite setup={isSetup(me)} />
          </div>
        )}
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
      { ...f, phone: f.phone.trim() || undefined, branchId: f.branchId || undefined },
      {
        onSuccess: (i) => {
          toast(i.status === 'WAITING_APPROVAL' ? `${i.fullName} added: the email leaves when your agency is verified` : `Invitation sent to ${i.email}`);
          setF({ ...EMPTY, role: f.role, branchId: f.branchId });
        },
      },
    );
  }

  return (
    <Card title="Invite a staff member" subtitle={setup ? 'Saved now, emailed when TransitPro verifies your agency.' : 'They get an email to choose their password.'} className="min-w-0">
      <form onSubmit={submit} noValidate className="flex flex-col gap-3.5">
        <TextField label="Full name" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} error={err('fullName')} />
        <TextField label="Email" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} error={err('email')} />
        <TextField label="Phone (optional)" type="tel" placeholder="6 77 12 34 56" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} error={err('phone')} />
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
        <Button type="submit" icon="send" loading={create.isPending} disabled={f.fullName.trim().length < 2 || !f.email.includes('@')}>
          {setup ? 'Add to my team' : 'Send the invitation'}
        </Button>
      </form>
    </Card>
  );
}

// Many people at once: the owner picks a file (CSV, Excel or PDF), checks the list, then invites everybody.
// The file is read in the browser; only the confirmed rows are sent.
function BulkInvite({ setup }: { setup: boolean }) {
  const branches = useBranches();
  const bulk = useBulkInvite();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [rows, setRows] = useState<PersonRow[] | null>(null);
  const [file, setFile] = useState('');
  const [reading, setReading] = useState(false);
  const [readError, setReadError] = useState<string | null>(null);
  const [role, setRole] = useState<Role>('COUNTER_AGENT');
  const [branchId, setBranchId] = useState('');
  const [skipped, setSkipped] = useState<{ row: number; email: string; reason: string }[]>([]);

  async function pick(f: File | undefined) {
    if (!f) return;
    setReading(true);
    setReadError(null);
    setSkipped([]);
    try {
      const found = await readPeopleFile(f, branches.data ?? []);
      if (found.length === 0) throw new Error('No email address found in this file');
      setRows(found.slice(0, 200));
      setFile(f.name);
    } catch (e) {
      setReadError(e instanceof Error ? e.message : 'This file could not be read');
      setRows(null);
    } finally {
      setReading(false);
      if (input.current) input.current.value = '';
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([templateCsv()], { type: 'text/csv' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: 'transitpro-staff.csv' });
    a.click();
    URL.revokeObjectURL(url);
  }

  function send() {
    if (!rows) return;
    bulk.mutate(
      rows.map((r) => ({ ...r, role: r.role ?? role, branchId: r.branchId ?? (branchId || undefined) })),
      {
        onSuccess: (res) => {
          toast(`${res.created.length} ${res.created.length === 1 ? 'person' : 'people'} invited${setup ? ': emailed when your agency is verified' : ''}`);
          setSkipped(res.skipped);
          setRows(null);
        },
      },
    );
  }

  return (
    <Card title="Invite many at once" subtitle="Have your staff in a list? Put it in a CSV, Excel or PDF file and invite everybody in one go.">
      <div className="flex flex-col gap-3.5">
        {!rows && (
          <>
            <ul className="flex flex-col gap-1.5 text-[13px] text-muted">
              <li>• A table with the columns <b className="text-body">name, email, phone, role, branch</b> keeps everything</li>
              <li>• Any other file (a PDF, a list): we take every email address in it</li>
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" icon="file" loading={reading} onClick={() => input.current?.click()}>
                Choose a file
              </Button>
              <Button variant="ghost" icon="arrowUpRight" onClick={download}>
                Template
              </Button>
            </div>
            <input ref={input} type="file" accept=".csv,.txt,.xlsx,.pdf" className="sr-only" aria-label="File with your staff" onChange={(e) => pick(e.target.files?.[0])} />
          </>
        )}
        {readError && <FormError message={readError} />}
        {rows && (
          <>
            <div className="flex items-center justify-between gap-2 text-sm">
              <span className="min-w-0 truncate font-semibold text-ink">
                {rows.length} found in {file}
              </span>
              <Button variant="ghost" icon="x" onClick={() => setRows(null)}>
                Other file
              </Button>
            </div>
            <ul className="max-h-[260px] divide-y divide-line overflow-y-auto rounded-xl border border-line">
              {rows.map((r, i) => (
                <li key={r.email} className="flex items-center gap-2 px-3 py-2 text-[13px]">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-ink">{r.fullName}</span>
                    <span className="block truncate text-muted">
                      {r.email}
                      {r.role ? ` · ${ROLE_LABEL[r.role]}` : ''}
                    </span>
                  </span>
                  <button type="button" aria-label={`Remove ${r.email}`} className="rounded-lg p-1.5 text-muted hover:bg-soft hover:text-ink" onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
            <SelectField label="Role (when the file has none)" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABEL[r]}
                </option>
              ))}
            </SelectField>
            <SelectField label="Branch (when the file has none)" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="">All branches</option>
              {branches.data?.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.city} · {b.name}
                </option>
              ))}
            </SelectField>
            <FormError message={bulk.isError ? errorMessage(bulk.error) : null} />
            <Button icon="send" loading={bulk.isPending} disabled={rows.length === 0} onClick={send}>
              Invite {rows.length} {rows.length === 1 ? 'person' : 'people'}
            </Button>
          </>
        )}
        {skipped.length > 0 && (
          <div role="status" className="rounded-xl bg-warning-tint p-3 text-[13px] text-warning">
            <b>Not invited ({skipped.length}):</b>
            <ul className="mt-1">
              {skipped.slice(0, 10).map((s) => (
                <li key={`${s.row}-${s.email}`}>
                  {s.email || `Row ${s.row}`}: {s.reason}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Card>
  );
}
