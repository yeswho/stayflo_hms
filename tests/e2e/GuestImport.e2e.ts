import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { clerk, clerkSetup } from '@clerk/testing/playwright';
import { expect, test } from '@playwright/test';
import { and, eq, inArray, isNull, notInArray } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '@/models/Schema';

// Unit 6.4 E2E, a guests CSV from check to rollback: a general manager matches the columns, checks the rows,
// imports them (the real worker, from src/workers, commits them in chunks) and rolls the import back.
//
// Uploading and reading the file need S3 (Unit 6.1 covers them), so the batch starts as the parse job leaves
// it: the CSV's rows staged. Like NightAudit.e2e.ts it signs in a real Clerk test user, so it runs only with
// E2E_CLERK_USER_EMAIL, E2E_CLERK_USER_ID and E2E_CLERK_ORG_ID set, and the worker needs Redis.

for (const file of ['.env', '.env.local']) {
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
}
const USER_EMAIL = process.env.E2E_CLERK_USER_EMAIL;
const USER_ID = process.env.E2E_CLERK_USER_ID;
const ORG_ID = process.env.E2E_CLERK_ORG_ID;

const CSV = [
  ['Name', 'Email', 'Phone'],
  ['Sita Sharma', 'sita.e2e@example.com', '9841000101'],
  ['Ram Thapa', 'ram.e2e@example.com', '9841000102'],
  ['Gita Rai', 'not-an-email', '9841000103'],
];

test.describe('guest import', () => {
  // eslint-disable-next-line playwright/no-skipped-test -- runs only where a Clerk test user is configured
  test.skip(!USER_EMAIL || !USER_ID || !ORG_ID || !process.env.CLERK_SECRET_KEY, 'Set E2E_CLERK_USER_EMAIL, E2E_CLERK_USER_ID and E2E_CLERK_ORG_ID to run (see TapeChart.e2e.ts).');

  test.setTimeout(180_000);

  let pool: Pool;
  let worker: ChildProcess | undefined;
  let batchId = '';

  test.beforeAll(async () => {
    await clerkSetup();
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    const db = drizzle({ client: pool, schema });
    await db.transaction(async (tx) => {
      await tx.insert(schema.organization).values({ id: ORG_ID!, name: 'E2E', clerkUpdatedAt: 0 }).onConflictDoNothing();
      await tx.insert(schema.orgMember).values({ orgId: ORG_ID!, userId: USER_ID!, clerkRole: 'org:member', clerkMembershipId: `e2e_${USER_ID}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 }).onConflictDoNothing();
      const [p] = await tx.insert(schema.property).values({ orgId: ORG_ID!, slug: `e2e-gi-${Date.now().toString(36)}`, name: 'E2E Guest Import', currentBusinessDate: '2026-12-07' }).returning({ id: schema.property.id });
      await tx.insert(schema.propertyMember).values({ orgId: ORG_ID!, propertyId: p!.id, userId: USER_ID!, role: 'general_manager', grantedBy: 'e2e' });
      // One guests batch in progress per group: free the slot from an earlier run
      await tx.update(schema.importBatch).set({ status: 'discarded' }).where(and(
        eq(schema.importBatch.orgId, ORG_ID!),
        isNull(schema.importBatch.propertyId),
        notInArray(schema.importBatch.status, ['committed', 'rolled_back', 'failed', 'discarded']),
      ));
      await tx.delete(schema.guest).where(and(eq(schema.guest.orgId, ORG_ID!), inArray(schema.guest.email, ['sita.e2e@example.com', 'ram.e2e@example.com'])));
      const [batch] = await tx.insert(schema.importBatch).values({
        orgId: ORG_ID!,
        entity: 'guests',
        status: 'parsed',
        fileKey: 'e2e/guests.csv',
        fileName: 'guests.csv',
        fileFormat: 'csv',
        fileBytes: 140,
        columns: CSV[0]!,
        counts: { rows: CSV.length - 1, skippedEmpty: 0 },
        createdBy: USER_ID!,
      }).returning({ id: schema.importBatch.id });
      batchId = batch!.id;
      await tx.insert(schema.importRow).values(CSV.slice(1).map((raw, i) => ({ orgId: ORG_ID!, batchId, rowNo: i + 2, raw })));
    });
    // The worker relays the outbox and runs the check, commit and rollback jobs, as in production
    worker = spawn('npx', ['tsx', '--conditions=react-server', 'src/workers/index.ts'], {
      env: { ...process.env, WORKER_PORT: '8092', WORKER_LOG_LEVEL: 'warning' },
      stdio: 'inherit',
    });
  });

  test.afterAll(async () => {
    worker?.kill('SIGTERM');
    await pool?.end();
  });

  test('matches, checks, imports and rolls back a guests file', async ({ page }) => {
    await page.goto('/');
    await clerk.signIn({ page, emailAddress: USER_EMAIL! });
    await page.evaluate(orgId => (window as unknown as { Clerk: { setActive: (p: { organization: string }) => Promise<void> } }).Clerk.setActive({ organization: orgId }), ORG_ID!);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/dashboard/imports/${batchId}`);

    // The headings are matched for us; save, then check every row
    await page.getByRole('button', { name: 'Save mapping' }).click();

    await expect(page.getByRole('status').filter({ hasText: 'Mapping saved.' })).toBeVisible();

    await page.getByRole('button', { name: 'Check rows' }).click();

    await expect(page.getByRole('heading', { name: 'Check results' })).toBeVisible({ timeout: 60_000 });

    // Two ready, one bad email: import the two
    await page.getByRole('button', { name: 'Import 2 rows' }).click();

    await expect(page.getByRole('heading', { name: 'Import results' })).toBeVisible({ timeout: 60_000 });

    const db = drizzle({ client: pool, schema });
    const imported = () => db.select({ email: schema.guest.email }).from(schema.guest).where(eq(schema.guest.importBatchId, batchId)).orderBy(schema.guest.email);

    expect(await imported()).toEqual([{ email: 'ram.e2e@example.com' }, { email: 'sita.e2e@example.com' }]);

    // Roll it back: asked first, then everything the import created is gone
    await page.getByRole('button', { name: 'Roll back import' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Roll back import' }).click();

    await expect(page.getByRole('heading', { name: 'Rolled back' })).toBeVisible({ timeout: 60_000 });
    expect(await imported()).toEqual([]);
  });
});
