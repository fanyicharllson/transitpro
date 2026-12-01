import nodemailer from 'nodemailer';
import { env } from '../config/env';

// Every email of the platform goes through here (codes, welcome, agency verification, staff invites...).
// Sent from the project Gmail account through Gmail SMTP: free, ~500 emails a day, to ANY address.
// Without SMTP_USER / SMTP_PASS (development) the email is printed in the server terminal instead.
//
// Modules write their emails in <module>.emails.ts (see auth.emails.ts) as plain data:
// greeting, paragraphs, code, button... This file turns that into a simple letter-style
// HTML email and a plain-text version. Every value is escaped, so a name or a reason
// typed by a user can never inject HTML into an email.

export interface Email {
  to: string;
  subject: string;
  preheader: string; // grey preview line next to the subject in the inbox
  greeting: string; // "Hi Marie,"
  paragraphs: string[];
  list?: string[]; // simple bullet list after the paragraphs
  code?: { value: string; expiresInMinutes: number };
  quote?: { label: string; text: string }; // e.g. the reason an agency was refused
  button?: { label: string; url: string };
  after?: string[]; // paragraphs after the code / button
  footnote?: string; // small grey line above the footer: "You get this because..."
}

const INK = '#0E1726';
const BODY = '#2B3445';
const MUTED = '#6B7280';
const LINE = '#E5E7EB';
const BLUE = '#1E4FD8';
// Dark mode: the email has no background of its own (it takes the mail app's, dark or light). Apps that read
// prefers-color-scheme (Apple Mail, iOS, Outlook) switch to these; Gmail recolors the text by itself.
const DARK = { ink: '#E8EDF6', body: '#C2CAD8', muted: '#8E99AD', line: '#2A3550', code: '#1F2B44', blue: '#8AABFF' };
const FONT = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "'SF Mono',Menlo,Consolas,'Courier New',monospace";

const esc = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const p = (text: string) => `<p class="tp-body" style="margin:0 0 16px;font:15px/1.65 ${FONT};color:${BODY}">${esc(text)}</p>`;

// 10 → "10 minutes", 2880 → "2 days"
function duration(minutes: number): string {
  if (minutes % 1440 === 0) return `${minutes / 1440} day${minutes === 1440 ? '' : 's'}`;
  if (minutes % 60 === 0) return `${minutes / 60} hour${minutes === 60 ? '' : 's'}`;
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}

export function renderHtml(e: Email): string {
  const code = e.code
    ? `<div class="tp-code" style="margin:6px 0 8px;padding:14px 18px;background:#F4F5F7;border-radius:6px;display:inline-block;font:600 30px/1 ${MONO};letter-spacing:7px;color:${INK}">${esc(e.code.value)}</div>
<p class="tp-muted" style="margin:0 0 20px;font:13px/1.5 ${FONT};color:${MUTED}">This code expires in ${duration(e.code.expiresInMinutes)} and works once.</p>`
    : '';
  const list = e.list
    ? `<ul style="margin:0 0 18px;padding-left:22px">${e.list.map((x) => `<li class="tp-body" style="margin:0 0 6px;font:15px/1.6 ${FONT};color:${BODY}">${esc(x)}</li>`).join('')}</ul>`
    : '';
  const quote = e.quote
    ? `<div class="tp-quote" style="margin:0 0 18px;padding:2px 0 2px 14px;border-left:3px solid ${LINE}">
<div class="tp-muted" style="font:600 13px/1.6 ${FONT};color:${MUTED}">${esc(e.quote.label)}</div>
<div class="tp-ink" style="font:15px/1.6 ${FONT};color:${INK}">${esc(e.quote.text)}</div></div>`
    : '';
  const button = e.button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 22px"><tr>
<td bgcolor="${BLUE}" style="background:${BLUE};border-radius:6px"><a href="${esc(e.button.url)}" target="_blank" style="display:inline-block;padding:11px 20px;font:600 14px ${FONT};color:#FFFFFF;text-decoration:none">${esc(e.button.label)}</a></td>
</tr></table>`
    : '';

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<title>${esc(e.subject)}</title>
<style>
:root { color-scheme: light dark; supported-color-schemes: light dark; }
@media (prefers-color-scheme: dark) {
  .tp-ink { color: ${DARK.ink} !important; }
  .tp-body { color: ${DARK.body} !important; }
  .tp-muted { color: ${DARK.muted} !important; }
  .tp-code { background: ${DARK.code} !important; color: ${DARK.ink} !important; }
  .tp-line { background: ${DARK.line} !important; }
  .tp-quote { border-left-color: ${DARK.line} !important; }
  .tp-brand { color: ${DARK.blue} !important; }
}
[data-ogsc] .tp-ink { color: ${DARK.ink} !important; }
[data-ogsc] .tp-body { color: ${DARK.body} !important; }
[data-ogsc] .tp-muted { color: ${DARK.muted} !important; }
[data-ogsb] .tp-code { background: ${DARK.code} !important; }
</style></head>
<body style="margin:0;padding:0">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(e.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:36px 22px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px"><tr><td>
<div class="tp-brand" style="font:800 18px ${FONT};color:${BLUE};letter-spacing:-0.2px;margin-bottom:34px">TransitPro</div>
<p class="tp-ink" style="margin:0 0 16px;font:15px/1.65 ${FONT};color:${INK}">${esc(e.greeting)}</p>
${e.paragraphs.map(p).join('\n')}
${list}${quote}${code}
${(e.after ?? []).map(p).join('\n')}
${button}
<p class="tp-body" style="margin:24px 0 0;font:15px/1.65 ${FONT};color:${BODY}">The TransitPro team</p>
<div class="tp-line" style="height:1px;background:${LINE};margin:36px 0 18px"></div>
${e.footnote ? `<p class="tp-muted" style="margin:0 0 8px;font:12px/1.6 ${FONT};color:${MUTED}">${esc(e.footnote)}</p>` : ''}
<p class="tp-muted" style="margin:0;font:12px/1.6 ${FONT};color:${MUTED}">TransitPro · Intercity buses and parcels · Cameroon<br>This mailbox is not monitored, please do not reply.</p>
</td></tr></table>
</td></tr></table>
</body></html>`;
}

export function renderText(e: Email): string {
  const out = ['TransitPro', '', e.greeting, '', ...e.paragraphs.flatMap((x) => [x, ''])];
  if (e.list) out.push(...e.list.map((x) => `- ${x}`), '');
  if (e.quote) out.push(`${e.quote.label}: ${e.quote.text}`, '');
  if (e.code) out.push(e.code.value, `This code expires in ${duration(e.code.expiresInMinutes)} and works once.`, '');
  for (const x of e.after ?? []) out.push(x, '');
  if (e.button) out.push(`${e.button.label}: ${e.button.url}`, '');
  out.push('The TransitPro team', '', '--');
  if (e.footnote) out.push(e.footnote);
  out.push('TransitPro · Intercity buses and parcels · Cameroon');
  return out.join('\n');
}

// Gmail SMTP over TLS. Created once, reused for every email.
const transport =
  env.SMTP_USER && env.SMTP_PASS
    ? nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000,
      })
    : null;

// Brevo's HTTPS API: works where the host blocks SMTP
async function sendWithBrevo(email: Email, text: string): Promise<void> {
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': env.BREVO_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: env.EMAIL_FROM_NAME, email: env.BREVO_SENDER },
      to: [{ email: email.to }],
      subject: email.subject,
      htmlContent: renderHtml(email),
      textContent: text,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw Object.assign(new Error('Brevo refused the email'), { code: `BREVO_${res.status}` });
}

// Sends now and throws if the provider refuses. Used by the email:test script.
export async function sendEmail(email: Email): Promise<void> {
  const text = renderText(email);

  const brevo = env.BREVO_API_KEY && env.BREVO_SENDER;
  if (!brevo && !transport) {
    console.log(`\n[EMAIL to ${email.to}] ${email.subject}\n${text}\n`);
    return;
  }

  try {
    if (brevo) return await sendWithBrevo(email, text);
    await transport!.sendMail({
      // Gmail only sends "from" the account itself; the display name is free
      from: { name: env.EMAIL_FROM_NAME, address: env.SMTP_USER },
      to: email.to,
      subject: email.subject,
      text,
      html: renderHtml(email),
    });
  } catch (err) {
    // Error code only (EAUTH = wrong app password, ECONNECTION = network...).
    // Never the subject or body (they can hold a code) nor the full error (it can hold addresses).
    const code = (err as { code?: string }).code ?? 'UNKNOWN';
    console.error(`[EMAIL] an email was not sent: ${code}`);
    throw new Error('Email could not be sent');
  }
}

// What the modules use: the API answers at once and the email leaves in the background.
//   - the user does not wait 1-2 s for Gmail
//   - "forgot password" answers in the same time whether the account exists or not
//   - a Gmail problem never breaks sign-up, approval...
export function queueEmail(email: Email): void {
  sendEmail(email).catch(() => {
    // already logged (error code only) in sendEmail
  });
}
