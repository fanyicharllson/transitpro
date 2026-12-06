import type { Email } from '../../lib/email';
import { env } from '../../config/env';
import { ROLE_NAME } from './hr.service';
import type { Role } from '@prisma/client';

// Owner: Lead (Fanyi Charllson). The invite to join an agency.
export function inviteEmail(
  invite: { email: string; fullName: string; role: Role; branchName: string | null; invitedBy: string },
  agencyName: string,
  token: string,
  days: number,
): Email {
  const first = invite.fullName.trim().split(/\s+/)[0] || 'there';
  const where = invite.branchName ? ` at the ${invite.branchName} branch` : '';
  const mobile = invite.role === 'DRIVER' || invite.role === 'COURIER';
  return {
    to: invite.email,
    subject: `${agencyName} invites you to TransitPro`,
    preheader: `Choose your password to start as ${ROLE_NAME[invite.role]}.`,
    greeting: `Hi ${first},`,
    paragraphs: [
      `${invite.invitedBy} added you to ${agencyName} on TransitPro as ${ROLE_NAME[invite.role]}${where}.`,
      `Open the link below and choose your password. Your login is ${invite.email}.`,
    ],
    button: { label: 'Choose my password', url: `${env.WEB_URL}/invite/${token}` },
    after: [
      `The link works once and expires in ${days} days.`,
      mobile ? 'Then download the TransitPro staff app and log in with the same email and password.' : 'Then log in on the dashboard with this email and password.',
    ],
    footnote: `You get this email because ${agencyName} invited ${invite.email}. If you do not know them, ignore it: nothing happens.`,
  };
}
