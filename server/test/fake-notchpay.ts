import { vi } from 'vitest';

// Notch Pay's API, played by the test: what the sandbox answers (measured in Nov 2026), under our control.
export const provider = {
  payments: new Map<string, { status: string; reference: string; merchant: string }>(),
  transfers: new Map<string, { status: string; reference: string; merchant: string }>(),
  nextPayment: 'processing', // status after the phone prompt
  nextTransfer: 'processing',
  down: false,
  refuse: false, // HTTP 422
  calls: [] as string[],
  reset() {
    this.payments.clear();
    this.transfers.clear();
    this.nextPayment = 'processing';
    this.nextTransfer = 'processing';
    this.down = false;
    this.refuse = false;
    this.calls = [];
  },
};

let n = 0;
const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export function installFakeNotchPay() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init?: { method?: string; body?: string; headers?: Record<string, string> }) => {
      const url = new URL(String(input));
      if (url.hostname !== 'api.notchpay.co') throw new Error(`Unexpected call to ${url.hostname}`);
      const method = init?.method ?? 'GET';
      const body = init?.body ? (JSON.parse(init.body) as Record<string, string>) : {};
      provider.calls.push(`${method} ${url.pathname}`);
      if (provider.down) throw new Error('network');
      if (provider.refuse) return reply(422, { message: 'Refused' });

      if (method === 'POST' && url.pathname === '/payments') {
        const reference = `trx.test_${++n}`;
        provider.payments.set(reference, { status: 'pending', reference, merchant: body.reference });
        return reply(201, { transaction: { reference, merchant_reference: body.reference, status: 'pending', amount: body.amount, currency: 'XAF', sandbox: true } });
      }
      const pay = /^\/payments\/(.+)$/.exec(url.pathname);
      if (pay) {
        const t = provider.payments.get(decodeURIComponent(pay[1]));
        if (!t) return reply(404, { message: 'Not found' });
        if (method === 'PUT') t.status = provider.nextPayment;
        return reply(200, { transaction: { reference: t.reference, merchant_reference: t.merchant, status: t.status } });
      }
      if (url.pathname === '/beneficiaries') return reply(201, { beneficiary: { id: `bn.test_${++n}` } });
      if (method === 'POST' && url.pathname === '/transfers') {
        if (!init?.headers?.['X-Grant']) return reply(401, { message: 'Grant required' });
        const reference = `trf.test_${++n}`;
        provider.transfers.set(reference, { status: provider.nextTransfer, reference, merchant: body.reference });
        return reply(201, { transfer: { reference, status: provider.nextTransfer } });
      }
      const trf = /^\/transfers\/(.+)$/.exec(url.pathname);
      if (trf) {
        const key = decodeURIComponent(trf[1]);
        const t = provider.transfers.get(key) ?? [...provider.transfers.values()].find((x) => x.merchant === key);
        return t ? reply(200, { transfer: { reference: t.reference, status: t.status } }) : reply(404, { message: 'Not found' });
      }
      if (url.pathname === '/balance') return reply(200, { balance: { available: 123456 } });
      return reply(404, { message: 'Unknown' });
    }),
  );
}
