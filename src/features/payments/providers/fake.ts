import type { LookupStatus, PaymentProvider } from './types';
import { ProviderError } from './types';

// A gateway that takes no money (Unit 10.3), for development and the end-to-end booking test: its page,
// `/api/payments/fake/<ref>`, has a Pay and a Cancel button, and the "bank" is a map in this process. Only
// usable with PAYMENTS_FAKE=1 (providers/index.ts). Like a real gateway, only `lookup` says what happened.

type Account = { amountMinor: bigint; state: 'pending' | 'paid' | 'cancelled' | 'refunded'; returnUrl: string };

const bank = (): Map<string, Account> => {
  const store = globalThis as typeof globalThis & { stayfloFakeBank?: Map<string, Account> };
  store.stayfloFakeBank ??= new Map();
  return store.stayfloFakeBank;
};

const transactionOf = (ref: string) => `T${ref.slice(5, 21)}`;

const STATUS: Record<Account['state'], LookupStatus> = { pending: 'pending', paid: 'succeeded', cancelled: 'failed', refunded: 'refunded' };

export const fake: PaymentProvider = {
  name: 'fake',
  currencies: ['NPR', 'INR', 'USD', 'EUR', 'GBP', 'AUD'],
  minimum: () => 1n,
  reportsAmount: true,
  defaultExpiryMinutes: 60,
  async initiate(_config, request) {
    const ref = `fake_${crypto.randomUUID().replaceAll('-', '')}`;
    bank().set(ref, { amountMinor: request.amountMinor, state: 'pending', returnUrl: request.returnUrl });
    return {
      providerRef: ref,
      paymentUrl: new URL(`/api/payments/fake/${ref}`, request.returnUrl).toString(),
      qrPayload: null,
      expiresAt: new Date(Date.now() + 60 * 60_000),
    };
  },
  async lookup(_config, providerRef) {
    const account = bank().get(providerRef);
    if (!account) {
      // Another process, or a restart: the fake bank forgot it, as a real one never would
      throw new ProviderError('unavailable', 'The fake gateway doesn\'t know this payment.');
    }
    return {
      status: STATUS[account.state],
      amountMinor: account.state === 'paid' || account.state === 'refunded' ? account.amountMinor : null,
      transactionId: account.state === 'paid' || account.state === 'refunded' ? transactionOf(providerRef) : null,
      providerStatus: account.state,
      raw: { state: account.state },
    };
  },
  async refund(_config, refund) {
    for (const [ref, account] of bank()) {
      if (transactionOf(ref) === refund.transactionId) {
        account.state = 'refunded';
      }
    }
  },
};

/** The fake gateway's page: what is being paid, and where the browser goes next. Null when unknown. */
export function fakePayment(ref: string): { amountMinor: bigint; state: Account['state']; returnUrl: string } | null {
  const account = bank().get(ref);
  return account ? { ...account } : null;
}

/** The guest pressed Pay or Cancel on the fake page; returns where to send the browser, with the reference. */
export function fakePaymentAnswer(ref: string, outcome: 'paid' | 'cancelled'): string | null {
  const account = bank().get(ref);
  if (!account || account.state !== 'pending') {
    return account ? withRef(account.returnUrl, ref) : null;
  }
  account.state = outcome;
  return withRef(account.returnUrl, ref);
}

function withRef(returnUrl: string, ref: string) {
  const url = new URL(returnUrl);
  url.searchParams.set('pidx', ref);
  return url.toString();
}
