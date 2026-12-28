import { describe, expect, it } from 'vitest';
import { fake, fakePayment, fakePaymentAnswer } from './fake';

// The fake gateway (Unit 10.3): what the guest presses on its page is what lookup reports, as a real
// gateway's status check would; a refund shows as refunded.

const config = { secretKey: '', testMode: true } as never;
const request = (returnUrl = 'http://localhost:3000/api/webhooks/khalti?o=org_a&i=x') => ({ amountMinor: 1_000_00n, returnUrl }) as never;

describe('fake gateway', () => {
  it('reports pending until the guest pays, then the amount and a transaction', async () => {
    const made = await fake.initiate(config, request());

    expect(made.paymentUrl).toBe(`http://localhost:3000/api/payments/fake/${made.providerRef}`);
    expect(await fake.lookup(config, made.providerRef)).toMatchObject({ status: 'pending', amountMinor: null });

    const next = fakePaymentAnswer(made.providerRef, 'paid')!;

    expect(new URL(next).searchParams.get('pidx')).toBe(made.providerRef);

    const paid = await fake.lookup(config, made.providerRef);

    expect(paid).toMatchObject({ status: 'succeeded', amountMinor: 1_000_00n });

    await fake.refund!(config, { transactionId: paid.transactionId!, amountMinor: 1_000_00n } as never);

    expect(fakePayment(made.providerRef)!.state).toBe('refunded');
  });

  it('keeps the first answer, and fails a cancelled payment', async () => {
    const made = await fake.initiate(config, request());
    fakePaymentAnswer(made.providerRef, 'cancelled');
    fakePaymentAnswer(made.providerRef, 'paid');

    expect(await fake.lookup(config, made.providerRef)).toMatchObject({ status: 'failed' });
  });

  it('doesn\'t know a payment it never made', async () => {
    await expect(fake.lookup(config, 'fake_0')).rejects.toMatchObject({ reason: 'unavailable' });
    expect(fakePaymentAnswer('fake_0', 'paid')).toBeNull();
  });
});
