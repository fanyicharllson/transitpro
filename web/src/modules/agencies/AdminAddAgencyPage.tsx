import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { PageHeader } from '../../app/AppLayout';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Feedback';
import { FormError, TextField } from '../../components/ui/Field';
import { useToast } from '../../components/ui/Toast';
import { errorMessage, fieldError } from '../../lib/api';
import { useCreateAgency } from './agencies.api';

const EMPTY = { name: '', headOffice: '', phone: '', email: '', ownerName: '', ownerEmail: '', ownerPhone: '', branchName: '', branchCity: '', branchAddress: '' };

// TransitPro team: add a client agency (contract signed on paper). Verified at once; the owner gets an email
// and chooses the password there. Nobody in the team ever knows it.
export function AdminAddAgencyPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const create = useCreateAgency();
  const [f, setF] = useState(EMPTY);
  const set = (k: keyof typeof EMPTY) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const err = (path: string) => fieldError(create.error, path);
  const branch = f.branchName || f.branchCity || f.branchAddress;

  function submit(e: FormEvent) {
    e.preventDefault();
    create.mutate(
      {
        agency: { name: f.name, headOffice: f.headOffice, phone: f.phone, email: f.email },
        owner: { fullName: f.ownerName, email: f.ownerEmail, phone: f.ownerPhone },
        branches: branch ? [{ name: f.branchName, city: f.branchCity, address: f.branchAddress }] : [],
      },
      {
        onSuccess: (a) => {
          toast(`${a.name} added. Its owner got an email.`);
          navigate(`/admin/agencies/${a.id}`);
        },
      },
    );
  }

  const ready = [f.name, f.headOffice, f.phone, f.email, f.ownerName, f.ownerEmail, f.ownerPhone].every((v) => v.trim().length > 1);
  return (
    <>
      <PageHeader title="Add an agency" subtitle="For an agency you already checked. It is verified at once, and its owner chooses a password by email." />
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        <div className="flex flex-wrap items-start gap-4">
          <Card title="Agency" className="min-w-0 flex-[1_1_320px]">
            <div className="flex flex-col gap-3.5">
              <TextField label="Name" value={f.name} onChange={set('name')} error={err('agency.name')} />
              <TextField label="Head office" placeholder="Douala, Akwa" value={f.headOffice} onChange={set('headOffice')} error={err('agency.headOffice')} />
              <TextField label="Phone" type="tel" value={f.phone} onChange={set('phone')} error={err('agency.phone')} />
              <TextField label="Email" type="email" value={f.email} onChange={set('email')} error={err('agency.email')} />
            </div>
          </Card>
          <Card title="Owner" className="min-w-0 flex-[1_1_320px]">
            <div className="flex flex-col gap-3.5">
              <TextField label="Full name" value={f.ownerName} onChange={set('ownerName')} error={err('owner.fullName')} />
              <TextField label="Email" type="email" value={f.ownerEmail} onChange={set('ownerEmail')} error={err('owner.email')} />
              <TextField label="Phone" type="tel" value={f.ownerPhone} onChange={set('ownerPhone')} error={err('owner.phone')} />
            </div>
          </Card>
          <Card title="First branch (optional)" className="min-w-0 flex-[1_1_320px]">
            <div className="flex flex-col gap-3.5">
              <TextField label="Branch name" value={f.branchName} onChange={set('branchName')} error={err('branches.0.name')} />
              <TextField label="City" value={f.branchCity} onChange={set('branchCity')} error={err('branches.0.city')} />
              <TextField label="Address" value={f.branchAddress} onChange={set('branchAddress')} error={err('branches.0.address')} />
            </div>
          </Card>
        </div>
        <FormError message={create.isError ? errorMessage(create.error) : null} />
        <div className="flex justify-end">
          <Button type="submit" icon="plus" loading={create.isPending} disabled={!ready}>
            Add the agency
          </Button>
        </div>
      </form>
    </>
  );
}
