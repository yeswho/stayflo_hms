import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { clerk, clerkSetup } from '@clerk/testing/playwright';
import { expect, test } from '@playwright/test';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '@/models/Schema';

// Unit 4.10 E2E, a stay through a night audit: a general manager books a stay for today, checks the guest
// in, runs the night audit from its page (the real worker, from src/workers, runs the steps) and, on the
// next business date, checks the guest out a night early with the audited room charge invoiced.
//
// Like FrontDesk.e2e.ts it signs in a real Clerk test user, so it runs only with E2E_CLERK_USER_EMAIL,
// E2E_CLERK_USER_ID and E2E_CLERK_ORG_ID set (see TapeChart.e2e.ts). The worker needs Redis
// (`docker compose up -d redis`, or REDIS_URL).

for (const file of ['.env', '.env.local']) {
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
}
const USER_EMAIL = process.env.E2E_CLERK_USER_EMAIL;
const USER_ID = process.env.E2E_CLERK_USER_ID;
const ORG_ID = process.env.E2E_CLERK_ORG_ID;
const BUSINESS_DATE = '2026-12-07';
const day = (n: number) => new Date(Date.UTC(2026, 11, 7 + n)).toISOString().slice(0, 10);

test.describe('night audit', () => {
  // eslint-disable-next-line playwright/no-skipped-test -- runs only where a Clerk test user is configured
  test.skip(!USER_EMAIL || !USER_ID || !ORG_ID || !process.env.CLERK_SECRET_KEY, 'Set E2E_CLERK_USER_EMAIL, E2E_CLERK_USER_ID and E2E_CLERK_ORG_ID to run (see TapeChart.e2e.ts).');

  test.setTimeout(180_000);

  const slug = `e2e-na-${Date.now().toString(36)}`;
  let pool: Pool;
  let worker: ChildProcess | undefined;
  let propertyId = '';

  test.beforeAll(async () => {
    await clerkSetup();
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    const db = drizzle({ client: pool, schema });
    await db.transaction(async (tx) => {
      await tx.insert(schema.organization).values({ id: ORG_ID!, name: 'E2E', clerkUpdatedAt: 0 }).onConflictDoNothing();
      await tx.insert(schema.orgMember).values({ orgId: ORG_ID!, userId: USER_ID!, clerkRole: 'org:member', clerkMembershipId: `e2e_${USER_ID}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 }).onConflictDoNothing();
      const [p] = await tx.insert(schema.property).values({ orgId: ORG_ID!, slug, name: 'E2E Night Audit', currentBusinessDate: BUSINESS_DATE }).returning({ id: schema.property.id });
      propertyId = p!.id;
      await tx.insert(schema.businessDay).values({ orgId: ORG_ID!, propertyId, businessDate: BUSINESS_DATE });
      await tx.insert(schema.propertyMember).values({ orgId: ORG_ID!, propertyId, userId: USER_ID!, role: 'general_manager', grantedBy: 'e2e' });
      const [type] = await tx.insert(schema.roomType).values({ orgId: ORG_ID!, propertyId, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: schema.roomType.id });
      await tx.insert(schema.room).values({ orgId: ORG_ID!, propertyId, roomTypeId: type!.id, number: '101', hkStatus: 'inspected' });
      await tx.insert(schema.roomTypeInventory).values(Array.from({ length: 5 }, (_, i) => ({ orgId: ORG_ID!, propertyId, roomTypeId: type!.id, stayDate: day(i), physical: 1 })));
      const [plan] = await tx.insert(schema.ratePlan).values({ orgId: ORG_ID!, propertyId, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: schema.ratePlan.id });
      await tx.insert(schema.ratePrice).values(Array.from({ length: 5 }, (_, i) => ({ orgId: ORG_ID!, propertyId, ratePlanId: plan!.id, roomTypeId: type!.id, stayDate: day(i), amountMinor: 5_000_00n })));
      await tx.insert(schema.guest).values({ orgId: ORG_ID!, firstName: 'Kiran', lastName: 'Bista', nationality: 'NP' });
    });
    // The worker relays the outbox and runs the audit's steps, as in production
    worker = spawn('npx', ['tsx', '--conditions=react-server', 'src/workers/index.ts'], {
      env: { ...process.env, WORKER_PORT: '8091', WORKER_LOG_LEVEL: 'warning' },
      stdio: 'inherit',
    });
  });

  test.afterAll(async () => {
    worker?.kill('SIGTERM');
    await pool?.end();
  });

  test('books, checks in, audits the night and checks out with an invoice', async ({ page }) => {
    await page.goto('/');
    await clerk.signIn({ page, emailAddress: USER_EMAIL! });
    await page.evaluate(orgId => (window as unknown as { Clerk: { setActive: (p: { organization: string }) => Promise<void> } }).Clerk.setActive({ organization: orgId }), ORG_ID!);
    await page.setViewportSize({ width: 1440, height: 900 });

    // The property's charge codes and taxes (room: service charge 10%, VAT 13%)
    await page.goto(`/dashboard/${slug}/settings/accounting`);
    await page.getByRole('button', { name: 'Add the standard setup' }).click();

    await expect(page.getByRole('status')).toHaveText('Standard setup added. Quotes now include taxes.');

    // Book two nights from today, assign room 101 and check in
    await page.goto(`/dashboard/${slug}/reservations/new?arrival=${BUSINESS_DATE}&departure=${day(2)}&adults=2`);
    await page.getByRole('button', { name: 'Select DLX BAR' }).click();
    await page.getByRole('combobox', { name: 'Find a guest' }).fill('Bista');
    await page.getByRole('option', { name: /Kiran Bista/ }).click();
    await page.getByRole('button', { name: 'Book' }).click();
    await page.waitForURL(/\/reservations\/[0-9a-f-]{36}$/);
    await page.goto(`/dashboard/${slug}`);
    await page.getByRole('button', { name: 'Assign 1 room' }).click();
    await page.getByRole('table', { name: 'Arrivals' }).getByRole('button', { name: 'Check in Kiran Bista' }).click();
    await page.getByLabel('Purpose of visit').fill('Holiday');
    await page.getByRole('button', { name: 'Check in to room 101' }).click();

    await expect(page.getByRole('status')).toHaveText('Checked in to room 101.');

    // Night audit: nothing open, start it, and follow the six steps to the end
    await page.goto(`/dashboard/${slug}/night-audit`);

    await expect(page.getByText('All pre-checks are resolved or acknowledged.')).toBeVisible();

    await page.getByRole('button', { name: 'Start night audit' }).click();

    await expect(page.getByRole('heading', { name: 'Audit of 7 Dec 2026' })).toBeVisible();
    await expect(page.getByText('The audit of 7 Dec 2026 finished at', { exact: false })).toBeVisible({ timeout: 90_000 });

    // The next day: check out a night early, leaving the audited night's charge on the invoice
    await page.goto(`/dashboard/${slug}`);
    await page.getByRole('table', { name: 'In house' }).getByRole('button', { name: 'Check out Kiran Bista' }).click();
    await page.getByRole('dialog').getByRole('button', { name: /Check out/ }).click();

    await expect(page.getByRole('status')).toHaveText('Checked out.');

    const db = drizzle({ client: pool, schema });
    const [prop] = await db.select({ date: schema.property.currentBusinessDate }).from(schema.property).where(eq(schema.property.id, propertyId));
    const charges = await db
      .select({ kind: schema.folioPosting.kind, amount: schema.folioPosting.amountMinor, date: schema.folioPosting.businessDate })
      .from(schema.folioPosting)
      .where(and(eq(schema.folioPosting.propertyId, propertyId), eq(schema.folioPosting.source, 'night_audit')));
    const invoices = await db.select({ id: schema.invoice.id, series: schema.invoice.series }).from(schema.invoice).where(eq(schema.invoice.propertyId, propertyId));
    const invoiced = await db
      .select({ amount: schema.folioPosting.amountMinor })
      .from(schema.invoicePosting)
      .innerJoin(schema.folioPosting, eq(schema.folioPosting.id, schema.invoicePosting.postingId))
      .where(eq(schema.invoicePosting.invoiceId, invoices[0]?.id ?? propertyId));
    const [stats] = await db.select().from(schema.dailyStat).where(eq(schema.dailyStat.propertyId, propertyId));

    expect(prop!.date).toBe(day(1));
    expect(charges.map(c => [c.kind, c.amount, c.date])).toEqual([['charge', 5_000_00n, BUSINESS_DATE], ['tax', 500_00n, BUSINESS_DATE], ['tax', 715_00n, BUSINESS_DATE]]);
    expect(invoices.map(i => i.series)).toEqual(['invoice']);
    expect(invoiced.reduce((sum, p) => sum + p.amount, 0n)).toBe(6_215_00n);
    expect(stats).toMatchObject({ businessDate: BUSINESS_DATE, roomsAvailable: 1, roomsSold: 1, occupancyBps: 10000 });
  });
});
