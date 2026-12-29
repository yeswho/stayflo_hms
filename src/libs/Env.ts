import { createEnv } from '@t3-oss/env-nextjs';
import * as z from 'zod';
import { billingSchema } from './BillingEnv';
import { fakePaymentsSchema } from './FakePaymentsEnv';
import { hostingSchema } from './HostingEnv';
import { keyringSchema } from './KeyringEnv';
import { storageSchema } from './StorageEnv';

export const Env = createEnv({
  server: {
    CLERK_SECRET_KEY: z.string().min(1),
    // Signing secret of the Clerk webhook endpoint (Dashboard → Webhooks). Optional so builds work without it;
    // /api/webhooks/clerk answers 503 until it is set.
    CLERK_WEBHOOK_SIGNING_SECRET: z.string().startsWith('whsec_').optional(),
    DATABASE_URL: z.string().min(1),
    // The worker's Redis. The app reads it for the platform queue dashboard (/admin/queues) and the website's
    // rate limits (src/server/rateLimit.ts); jobs are still queued through the outbox. Same default as WorkerEnv.ts.
    REDIS_URL: z.string().min(1).default('redis://127.0.0.1:6379'),
    // Hotel websites live at `{slug}.<SITE_DOMAIN>` (Unit 10.2, ADR-031): `stayflo.com` in production,
    // `localhost:3000` in development. A port is part of it. Unset: no host routing, every host is the app.
    SITE_DOMAIN: z.string().regex(/^[a-z0-9.-]+(?::\d{1,5})?$/).optional(),
    // Object storage (StorageEnv.ts): ID scans, invoice PDFs. Optional: without it, uploads are off.
    ...storageSchema,
    // Per-property secrets (payment gateway keys; Unit 4.5). Optional: without it gateways can't be set up.
    ...keyringSchema,
    ...fakePaymentsSchema,
    // Hotels' own domains (Unit 10.4, HostingEnv.ts). Unset: the editor doesn't offer them.
    ...hostingSchema,
    // StayFlo's Stripe account for groups outside Nepal (Unit 12.4, BillingEnv.ts). Unset: billed by hand.
    ...billingSchema,
  },
  client: {
    NEXT_PUBLIC_APP_URL: z.string().optional(),
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: z.string().min(1),
    NEXT_PUBLIC_LOGGING_LEVEL: z.enum(['error', 'info', 'debug', 'warning', 'trace', 'fatal']).default('info'),
    NEXT_PUBLIC_BETTER_STACK_SOURCE_TOKEN: z.string().optional(),
    NEXT_PUBLIC_BETTER_STACK_INGESTING_HOST: z.string().optional(),
  },
  shared: {
    NODE_ENV: z.enum(['test', 'development', 'production']).optional(),
  },
  // You need to destructure all the keys manually
  runtimeEnv: {
    CLERK_SECRET_KEY: process.env.CLERK_SECRET_KEY,
    CLERK_WEBHOOK_SIGNING_SECRET: process.env.CLERK_WEBHOOK_SIGNING_SECRET,
    DATABASE_URL: process.env.DATABASE_URL,
    REDIS_URL: process.env.REDIS_URL || undefined,
    SITE_DOMAIN: process.env.SITE_DOMAIN || undefined,
    S3_ENDPOINT: process.env.S3_ENDPOINT,
    S3_REGION: process.env.S3_REGION,
    S3_BUCKET: process.env.S3_BUCKET,
    S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
    ENCRYPTION_KEY: process.env.ENCRYPTION_KEY,
    ENCRYPTION_KEY_VERSION: process.env.ENCRYPTION_KEY_VERSION,
    ENCRYPTION_KEY_PREVIOUS: process.env.ENCRYPTION_KEY_PREVIOUS,
    PAYMENTS_FAKE: process.env.PAYMENTS_FAKE || undefined,
    DOMAIN_HOSTING: process.env.DOMAIN_HOSTING || undefined,
    STRIPE_BILLING_SECRET_KEY: process.env.STRIPE_BILLING_SECRET_KEY || undefined,
    STRIPE_BILLING_WEBHOOK_SECRET: process.env.STRIPE_BILLING_WEBHOOK_SECRET || undefined,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
    NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:
      process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
    NEXT_PUBLIC_LOGGING_LEVEL: process.env.NEXT_PUBLIC_LOGGING_LEVEL,
    NEXT_PUBLIC_BETTER_STACK_SOURCE_TOKEN: process.env.NEXT_PUBLIC_BETTER_STACK_SOURCE_TOKEN,
    NEXT_PUBLIC_BETTER_STACK_INGESTING_HOST: process.env.NEXT_PUBLIC_BETTER_STACK_INGESTING_HOST,
    NODE_ENV: process.env.NODE_ENV,
  },
});
