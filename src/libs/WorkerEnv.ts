import * as z from 'zod';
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
