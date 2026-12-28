import type { EmailProvider } from './types';
import { loadWorkerEnv } from '@/libs/WorkerEnv';
import { logEmail } from './log';
import { resend } from './resend';

// The email provider the worker sends with (ADR-032): EMAIL_PROVIDER, default `log`. Tests replace it.

let override: EmailProvider | null = null;

/** Replaces the provider (tests); null goes back to the configured one. */
export function setEmailProvider(provider: EmailProvider | null) {
  override = provider;
}

export function emailProvider(): EmailProvider {
  if (override) {
    return override;
  }
  const env = loadWorkerEnv();
  if (env.EMAIL_PROVIDER === 'resend') {
    if (!env.RESEND_API_KEY) {
      throw new Error('EMAIL_PROVIDER=resend needs RESEND_API_KEY');
    }
    return resend(env.RESEND_API_KEY);
  }
  return logEmail;
}

export function emailSender(): string {
  return loadWorkerEnv().EMAIL_FROM;
}
