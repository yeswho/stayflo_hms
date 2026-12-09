// The payment gateway contract (ADR-012, ARCHITECTURE §11). An adapter only talks to its provider: no
// database, no ledger. Callbacks are never trusted; `lookup` is what decides whether money arrived.

export type Http = typeof fetch;

export type ProviderConfig = { secretKey: string; testMode: boolean };

type InitiateRequest = {
  /** Minor units of `currency`. */
  amountMinor: bigint;
  currency: string;
  /** Our reference, echoed back by the provider (the intent id). */
  orderId: string;
  orderName: string;
  /** Where the provider sends the guest's browser after paying. */
  returnUrl: string;
  websiteUrl: string;
};

type Initiated = { providerRef: string; paymentUrl: string; expiresAt: Date };

export type LookupStatus = 'pending' | 'succeeded' | 'failed' | 'expired' | 'refunded';

type LookupResult = {
  status: LookupStatus;
  /** What the provider says was paid, in minor units (compare it with the intent: never trust a callback). */
  amountMinor: bigint | null;
  transactionId: string | null;
  /** The provider's own word for the status, kept for support. */
  providerStatus: string;
  raw: unknown;
};

export type PaymentProvider = {
  name: 'khalti' | 'fonepay';
  /** Currencies the provider takes. */
  currencies: readonly string[];
  /** The smallest amount it accepts, in minor units. */
  minimumMinor: bigint;
  initiate: (config: ProviderConfig, request: InitiateRequest, http?: Http) => Promise<Initiated>;
  lookup: (config: ProviderConfig, providerRef: string, http?: Http) => Promise<LookupResult>;
  /** Pays money back through the provider; whole when `amountMinor` is omitted. Absent when unsupported. */
  refund?: (config: ProviderConfig, refund: { transactionId: string; amountMinor?: bigint }, http?: Http) => Promise<void>;
};

/** A provider call that didn't work: bad credentials, a refused request, or the provider unreachable. */
export class ProviderError extends Error {
  constructor(public readonly reason: 'unauthorized' | 'rejected' | 'unavailable', message: string, public readonly detail?: unknown) {
    super(message);
    this.name = 'ProviderError';
  }
}
