// The email provider contract (ADR-032, ARCHITECTURE §11). An adapter only talks to its provider: no
// database. The job that sends records what was sent; the provider's idempotency key keeps a retried send
// (after the provider took it, before our record committed) from arriving twice.

export type Http = typeof fetch;

export type EmailMessage = {
  to: string;
  from: string;
  /** The hotel's own address, so the guest's reply reaches the hotel. */
  replyTo?: string;
  subject: string;
  html: string;
  text: string;
  /** Stable per email: the same key twice is one email at the provider. */
  idempotencyKey: string;
  /** Files sent with it (a city ledger statement's PDF, Unit 11.3), their bytes base64-encoded. */
  attachments?: Array<{ filename: string; contentBase64: string }>;
};

export type EmailProvider = {
  name: 'resend' | 'log';
  send: (message: EmailMessage, http?: Http) => Promise<{ id: string }>;
};

/** A send that didn't work: refused credentials, a refused message, or the provider unreachable. */
export class EmailError extends Error {
  constructor(public readonly reason: 'unauthorized' | 'rejected' | 'unavailable', message: string, public readonly detail?: unknown) {
    super(message);
    this.name = 'EmailError';
  }
}
