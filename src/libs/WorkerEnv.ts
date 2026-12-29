import * as z from 'zod';
import { cbmsSchema } from './CbmsEnv';
import { fakePaymentsSchema } from './FakePaymentsEnv';
import { fxSchema } from './FxEnv';
import { hostingSchema } from './HostingEnv';
import { keyringSchema } from './KeyringEnv';
import { storageSchema } from './StorageEnv';

// Environment of the background worker (src/workers). Separate from Env.ts, which requires the
// Next.js app's Clerk keys: the worker runs without them and never reads NEXT_PUBLIC_* variables.

const schema = z.object({
  DATABASE_URL: z.string().min(1),
  /** Unpooled (direct) endpoint for long relay and job transactions (ADR-028). Falls back to DATABASE_URL. */
  DATABASE_URL_DIRECT: z.string().min(1).optional(),
  REDIS_URL: z.string().min(1).default('redis://127.0.0.1:6379'),
  /** Port of the /healthz endpoint. */
  WORKER_PORT: z.coerce.number().int().positive().default(8081),
  WORKER_LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warning', 'error', 'fatal']).default('info'),
  NODE_ENV: z.enum(['test', 'development', 'production']).optional(),
  /** Sentry project for the worker: dead jobs are reported there. Unset: they are only logged. */
  SENTRY_DSN: z.string().url().optional(),
  /** Per-property secrets: the worker decrypts gateway keys to verify payments (Unit 4.5). */
  ...keyringSchema,
  /** The fake payment gateway for development and e2e (Unit 10.3); never in production. */
  ...fakePaymentsSchema,
  /**
   * Transactional email (Unit 10.3, ADR-032). `resend` sends through Resend with RESEND_API_KEY; `log`
   * (the default) only logs each email, for development and tests. EMAIL_FROM is the sender, on a domain
   * verified with the provider; the hotel's own address is the reply-to.
   */
  EMAIL_PROVIDER: z.enum(['resend', 'log']).default('log'),
  RESEND_API_KEY: z.string().startsWith('re_').optional(),
  EMAIL_FROM: z.string().min(3).default('StayFlo <bookings@stayflo.com>'),
  /** Hotel websites' domain (ADR-031), for the booking links in guests' emails; unset: no link. */
  SITE_DOMAIN: z.string().regex(/^[a-z0-9.-]+(?::\d{1,5})?$/).optional(),
  /**
   * Hotels' own domains (Unit 10.4, ADR-033): the worker checks their DNS and adds them to the hosting project.
   * With `vercel`: an API token allowed to manage the project's domains, the project's ID and, for a team
   * project, the team's ID.
   */
  ...hostingSchema,
  VERCEL_API_TOKEN: z.string().min(1).optional(),
  VERCEL_PROJECT_ID: z.string().min(1).optional(),
  VERCEL_TEAM_ID: z.string().min(1).optional(),
  /** IRD's CBMS (Unit 11.1, ADR-034): Nepal invoices and credit notes are posted there. */
  ...cbmsSchema,
  /** Nepal Rastra Bank's daily forex rates for group consolidation (Unit 11.4, ADR-036). */
  ...fxSchema,
  /** Object storage: the worker stores invoice PDFs (Unit 4.8). */
  ...storageSchema,
  /** Chromium for invoice PDFs; default: the browser Playwright installed (`npx playwright install chromium`). */
  PDF_CHROMIUM_PATH: z.string().min(1).optional(),
});

export type WorkerEnv = z.infer<typeof schema>;

export function loadWorkerEnv(source: Record<string, string | undefined> = process.env): WorkerEnv {
  const empty = (value: string | undefined) => (value === '' ? undefined : value);
  return schema.parse(Object.fromEntries(Object.entries(source).map(([key, value]) => [key, empty(value)])));
}
