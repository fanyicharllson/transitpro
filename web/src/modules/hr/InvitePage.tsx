import { useState, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ROLE_LABEL } from '../../app/nav';
import { AuthShell } from '../auth/AuthShell';
import { Button } from '../../components/ui/Button';
import { Skeleton } from '../../components/ui/Feedback';
import { FormError, PasswordField, TextField } from '../../components/ui/Field';
import { Icon } from '../../components/ui/Icon';
import { errorMessage, fieldError } from '../../lib/api';
import { useAcceptInvite, useInvitePreview } from './hr.api';

// The link in the invitation email: the person sees who invited them, chooses a password, and is logged in.
// Drivers and couriers then use the staff app (the dashboard tells them).
export function InvitePage() {
  const token = useParams().token ?? '';
  const navigate = useNavigate();
  const invite = useInvitePreview(token);
  const accept = useAcceptInvite(token);
  const [p, setP] = useState({ password: '', again: '' });
  const [name, setName] = useState<string | null>(null);
  const mismatch = p.again.length > 0 && p.again !== p.password;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (mismatch || p.password.length < 8) return;
    accept.mutate({ password: p.password, fullName: name?.trim() || undefined }, { onSuccess: () => navigate('/', { replace: true }) });
  }

  return (
    <AuthShell>
      {invite.isPending ? (
        <div className="flex flex-col gap-4">
          <Skeleton className="h-16 w-16 rounded-2xl" />
          <Skeleton className="h-8 w-3/4" />
          <Skeleton className="h-24" />
        </div>
      ) : invite.isError ? (
        <div className="flex flex-col items-start gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-danger-tint text-danger">
            <Icon name="alert" />
          </span>
          <h1 className="text-[26px] font-extrabold tracking-[-0.5px] text-ink">This link does not work</h1>
          <p className="text-[15px] text-muted">{errorMessage(invite.error)}</p>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="flex flex-col gap-4">
          <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-warning-tint text-xl font-extrabold text-warning">{invite.data.agencyInitials}</span>
          <div>
            <h1 className="text-[26px] font-extrabold tracking-[-0.5px] text-ink">Join {invite.data.agencyName}</h1>
            <p className="mt-1 text-[15px] text-muted">
              {invite.data.invitedBy} invited you as <b className="text-ink">{ROLE_LABEL[invite.data.role]}</b>
              {invite.data.branchName ? ` at ${invite.data.branchName}` : ''}.
            </p>
          </div>
          <div className="rounded-xl bg-soft px-3.5 py-3 text-sm">
            <span className="block text-xs text-muted">Your login</span>
            <span className="font-semibold text-ink">{invite.data.email}</span>
          </div>
          <TextField label="Your full name" value={name ?? invite.data.fullName} onChange={(e) => setName(e.target.value)} error={fieldError(accept.error, 'fullName')} />
          <PasswordField label="Choose a password" autoComplete="new-password" hint="At least 8 characters" value={p.password} onChange={(e) => setP({ ...p, password: e.target.value })} error={fieldError(accept.error, 'password')} />
          <PasswordField label="Password again" autoComplete="new-password" value={p.again} onChange={(e) => setP({ ...p, again: e.target.value })} error={mismatch ? 'The two passwords are different' : undefined} />
          <FormError message={accept.isError && !fieldError(accept.error, 'password') ? errorMessage(accept.error) : null} />
          <Button type="submit" size="lg" loading={accept.isPending} disabled={p.password.length < 8 || p.again !== p.password}>
            Join {invite.data.agencyName}
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
