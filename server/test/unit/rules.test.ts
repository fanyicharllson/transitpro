import { createHmac } from 'crypto';
import { describe, expect, it } from 'vitest';
import { deliveryOtp, inviteToken, matchesHash, sha256, ticketCode, trackingCode } from '../../src/lib/codes';
import { isValidWebhookSignature, operatorOf, toInternationalPhone } from '../../src/lib/notchpay';
import { priceParcel } from '../../src/modules/parcels/parcels.pricing';
import { renderHtml, renderText } from '../../src/lib/email';
import { registerAgencySchema } from '../../src/modules/agencies/agencies.schemas';
import { passwordSchema, phoneSchema } from '../../src/modules/auth/auth.schemas';

describe('parcel price', () => {
  const base = { weightKg: 4.2, homeDelivery: false, insured: false, declaredValue: 0 };
  it.each([
    [{}, 2250], // 1000 + 5 started kg x 250
    [{ weightKg: 1 }, 1250],
    [{ weightKg: 1.01 }, 1500],
    [{ homeDelivery: true }, 3250],
    [{ insured: true, declaredValue: 100_000 }, 4250], // 2 %
    [{ insured: true, declaredValue: 1000 }, 2750], // never less than 500
    [{ declaredValue: 1_000_000 }, 2250], // not insured: the value costs nothing
  ])('%j costs %i FCFA', (over, total) => {
    expect(priceParcel({ ...base, ...over }).total).toBe(total);
  });
});

describe('codes', () => {
  it('makes readable tracking codes from the city, accents removed', () => {
    expect(trackingCode('Yaoundé')).toMatch(/^TP-YAO-[2-9A-HJ-NP-Z]{5}$/);
    expect(trackingCode('Édéa')).toMatch(/^TP-EDE-/);
    expect(ticketCode()).toMatch(/^TK-.{5}$/);
  });
  it('makes 4-digit delivery codes and long invite tokens', () => {
    for (let i = 0; i < 50; i++) expect(deliveryOtp()).toMatch(/^\d{4}$/);
    expect(inviteToken()).toHaveLength(48);
  });
  it('only matches the right code', () => {
    expect(matchesHash('1234', sha256('1234'))).toBe(true);
    expect(matchesHash('1235', sha256('1234'))).toBe(false);
    expect(matchesHash('1234', 'abcd')).toBe(false);
  });
});

describe('Mobile Money numbers', () => {
  it.each([
    ['677112233', 'cm.mtn'],
    ['+237 650 11 22 33', 'cm.mtn'],
    ['681112233', 'cm.mtn'],
    ['699112233', 'cm.orange'],
    ['655112233', 'cm.orange'],
    ['685112233', 'cm.orange'],
    ['620112233', null],
    ['233112233', null],
    ['67711', null],
  ])('%s is %s', (phone, operator) => expect(operatorOf(phone)).toBe(operator));

  it('writes every number in the international form', () => {
    expect(toInternationalPhone('677 11 22 33')).toBe('+237677112233');
    expect(toInternationalPhone('237677112233')).toBe('+237677112233');
    expect(toInternationalPhone('+33612345678')).toBe('+33612345678');
  });
});

describe('webhook signature', () => {
  const body = Buffer.from('{"reference":"x"}');
  const good = createHmac('sha256', 'hsk_test_unit').update(body).digest('hex');
  it('accepts our signature only, on the exact bytes', () => {
    expect(isValidWebhookSignature(body, good)).toBe(true);
    expect(isValidWebhookSignature(Buffer.from('{"reference":"y"}'), good)).toBe(false);
    expect(isValidWebhookSignature(body, 'bad')).toBe(false);
    expect(isValidWebhookSignature(body, undefined)).toBe(false);
    expect(isValidWebhookSignature(undefined, good)).toBe(false);
  });
});

describe('input rules', () => {
  it('cleans phone numbers', () => {
    expect(phoneSchema.parse('+237 6 70-00.00 00')).toBe('+237670000000');
    expect(phoneSchema.safeParse('12').success).toBe(false);
  });
  it('refuses short passwords and passwords bcrypt would cut', () => {
    expect(passwordSchema.safeParse('short').success).toBe(false);
    expect(passwordSchema.safeParse('é'.repeat(40)).success).toBe(false);
    expect(passwordSchema.safeParse('Password123').success).toBe(true);
  });
  it('never takes a status from the agency sign-up form', () => {
    const parsed = registerAgencySchema.parse({
      agency: { name: 'Test', headOffice: 'Douala', phone: '670000000', email: 'A@B.cm', status: 'APPROVED' },
      owner: { fullName: 'Own Er', email: 'o@b.cm', phone: '670000001', password: 'Password123', role: 'PLATFORM_ADMIN' },
    });
    expect(parsed.agency).not.toHaveProperty('status');
    expect(parsed.owner).not.toHaveProperty('role');
    expect(parsed.agency.email).toBe('a@b.cm');
  });
});

describe('emails', () => {
  const email = { to: 'a@b.cm', subject: 'Hi', preheader: 'p', greeting: 'Hi,', paragraphs: ['<script>alert(1)</script>'], list: ['x'], quote: { label: 'Reason', text: '<b>' }, code: { value: '123456', expiresInMinutes: 10 }, button: { label: 'Open', url: 'https://x.cm/?a="1"' }, after: ['bye'], footnote: 'why' };
  it('escapes everything a user typed', () => {
    const html = renderHtml(email);
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('expires in 10 minutes');
  });
  it('has a plain text version', () => {
    expect(renderText(email)).toContain('123456');
    expect(renderText({ ...email, code: { value: '1', expiresInMinutes: 2880 } })).toContain('2 days');
    expect(renderText({ ...email, code: { value: '1', expiresInMinutes: 60 } })).toContain('1 hour');
  });
});
