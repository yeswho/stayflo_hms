// The payment gateway contract (ADR-012, ARCHITECTURE §11). An adapter only talks to its provider: no
// database, no ledger. Callbacks are never trusted; `lookup` is what decides whether money arrived.

export type Http = typeof fetch;

/** The real gateways (the fake one is for development and e2e only, Unit 10.3). */
export type GatewayName = 'khalti' | 'fonepay' | 'stripe' | 'razorpay';

/**
 * Decrypted credentials and mode. Khalti uses the secret key; Fonepay merchant code, username, password and
 * secret key; Stripe the secret key and webhook secret; Razorpay the key id, key secret and webhook secret.
 */
export type ProviderConfig = { secretKey: string; testMode: boolean; merchantCode?: string; username?: string; password?: string; keyId?: string; webhookSecret?: string };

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

type Initiated = {
  providerRef: string;
  /** A page the guest opens (Khalti); null for a QR-only provider. */
  paymentUrl: string | null;
  /** Text to show as a QR code for the guest to scan (Fonepay's EMV payload); null when there is none. */
  qrPayload: string | null;
  expiresAt: Date;
};

export type LookupStatus = 'pending' | 'succeeded' | 'failed' | 'expired' | 'refunded';

type LookupResult = {
  status: LookupStatus;
  /**
   * What the provider says was paid, in minor units (compared with the intent: never trust a callback).
   * Null when the provider's status check doesn't report it (Fonepay: the amount is fixed in the QR).
   */
  amountMinor: bigint | null;
  transactionId: string | null;
  /** The provider's own word for the status, kept for support. */
  providerStatus: string;
  raw: unknown;
};

export type PaymentProvider = {
  name: GatewayName | 'fake';
  /** Currencies the provider takes. */
  currencies: readonly string[];
  /** The smallest amount it accepts in this currency, in minor units. */
  minimum: (currency: string) => bigint;
  /** Whether a successful lookup always reports the paid amount; if so, a missing amount is refused too. */
  reportsAmount: boolean;
  /** How long a request stays payable when the provider doesn't say (minutes). */
  defaultExpiryMinutes: number;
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
