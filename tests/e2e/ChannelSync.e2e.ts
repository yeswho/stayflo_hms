import type { ChildProcess } from 'node:child_process';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { clerk, clerkSetup } from '@clerk/testing/playwright';
import { expect, test } from '@playwright/test';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '@/models/Schema';

// Unit 9.5 E2E, an OTA channel end to end on the fake channel: a general manager connects it, maps a room and
// rate, starts syncing, changes a price (the real worker pushes it), simulates an OTA booking (the worker books
// it) and finds it on the tape chart with its OTA badge.
//
// Like GuestImport.e2e.ts it signs in a real Clerk test user, so it runs only with E2E_CLERK_USER_EMAIL,
// E2E_CLERK_USER_ID and E2E_CLERK_ORG_ID set; the worker needs Redis and the server ENCRYPTION_KEY.

for (const file of ['.env', '.env.local']) {
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
}
const USER_EMAIL = process.env.E2E_CLERK_USER_EMAIL;
const USER_ID = process.env.E2E_CLERK_USER_ID;
const ORG_ID = process.env.E2E_CLERK_ORG_ID;
const TODAY = '2026-12-07';
const NIGHTS = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];

test.describe('OTA channel sync', () => {
  // eslint-disable-next-line playwright/no-skipped-test -- runs only where a Clerk test user is configured
  test.skip(!USER_EMAIL || !USER_ID || !ORG_ID || !process.env.CLERK_SECRET_KEY || !process.env.ENCRYPTION_KEY, 'Set E2E_CLERK_USER_EMAIL, E2E_CLERK_USER_ID, E2E_CLERK_ORG_ID and ENCRYPTION_KEY to run (see TapeChart.e2e.ts).');

  test.setTimeout(240_000);

  let pool: Pool;
  let worker: ChildProcess | undefined;
  let slug = '';
  let propertyId = '';

  test.beforeAll(async () => {
    await clerkSetup();
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    const db = drizzle({ client: pool, schema });
    slug = `e2e-ch-${Date.now().toString(36)}`;
    await db.transaction(async (tx) => {
      await tx.insert(schema.organization).values({ id: ORG_ID!, name: 'E2E', clerkUpdatedAt: 0 }).onConflictDoNothing();
      await tx.insert(schema.orgMember).values({ orgId: ORG_ID!, userId: USER_ID!, clerkRole: 'org:member', clerkMembershipId: `e2e_${USER_ID}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 }).onConflictDoNothing();
      const [p] = await tx.insert(schema.property).values({ orgId: ORG_ID!, slug, name: 'E2E Channels', currentBusinessDate: TODAY }).returning({ id: schema.property.id });
      propertyId = p!.id;
      await tx.insert(schema.propertyMember).values({ orgId: ORG_ID!, propertyId, userId: USER_ID!, role: 'general_manager', grantedBy: 'e2e' });
      const [dlx] = await tx.insert(schema.roomType).values({ orgId: ORG_ID!, propertyId, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3 }).returning({ id: schema.roomType.id });
      await tx.insert(schema.room).values({ orgId: ORG_ID!, propertyId, roomTypeId: dlx!.id, number: '101', floor: '1' });
      await tx.insert(schema.roomTypeInventory).values(NIGHTS.map(stayDate => ({ orgId: ORG_ID!, propertyId, roomTypeId: dlx!.id, stayDate, physical: 1 })));
      const [bar] = await tx.insert(schema.ratePlan).values({ orgId: ORG_ID!, propertyId, code: 'BAR', name: 'Best available', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: schema.ratePlan.id });
      await tx.insert(schema.ratePrice).values(NIGHTS.map(stayDate => ({ orgId: ORG_ID!, propertyId, ratePlanId: bar!.id, roomTypeId: dlx!.id, stayDate, amountMinor: 5_000_00n })));
    });
    // The worker relays the outbox and runs the push, pull and apply jobs, as in production
    worker = spawn('npx', ['tsx', '--conditions=react-server', 'src/workers/index.ts'], {
      env: { ...process.env, WORKER_PORT: '8093', WORKER_LOG_LEVEL: 'warning' },
      stdio: 'inherit',
    });
  });

  test.afterAll(async () => {
    worker?.kill('SIGTERM');
    await pool?.end();
  });

  test('connects, maps, pushes a price change and books an OTA booking onto the tape chart', async ({ page }) => {
    await page.goto('/');
    await clerk.signIn({ page, emailAddress: USER_EMAIL! });
    await page.evaluate(orgId => (window as unknown as { Clerk: { setActive: (p: { organization: string }) => Promise<void> } }).Clerk.setActive({ organization: orgId }), ORG_ID!);
    await page.setViewportSize({ width: 1440, height: 900 });
    const db = drizzle({ client: pool, schema });

    // Connect the fake channel and map its double room and rate
    await page.goto(`/dashboard/${slug}/settings/channels`);
    await page.getByRole('button', { name: 'Connect Fake channel (testing)' }).click();
    await page.getByLabel('Property ID').fill(`fake-${slug}`);
    await page.getByRole('button', { name: 'Save and check' }).click();
    await page.getByRole('button', { name: 'Map rooms and rates' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByRole('button', { name: 'Read rooms and rates' }).click();
    await sheet.getByLabel('Room type for Double room').selectOption({ label: 'DLX · Deluxe' });
    await sheet.getByLabel('Rate plan for Best available, Double room').selectOption({ label: 'BAR · Best available' });
    await sheet.getByRole('button', { name: 'Save mapping' }).click();
    await page.getByRole('button', { name: 'Start syncing' }).click();

    await expect(page.getByText('Syncing')).toBeVisible();

    // Change a price: the worker pushes it to the channel
    await page.goto(`/dashboard/${slug}/rates`);
    await page.getByRole('button', { name: /^DLX, Tue 8 Dec 2026/ }).click();
    await page.keyboard.type('6500');
    await page.keyboard.press('Enter');

    await expect(page.getByText('NPR 6,500 saved for DLX on 8 Dec 2026.')).toBeVisible();
    await expect.poll(async () => (await db.select().from(schema.channelSyncLog).where(and(eq(schema.channelSyncLog.propertyId, propertyId)))).some(log => log.items > 0 && log.error === null), { timeout: 90_000 }).toBe(true);

    // An OTA booking arrives: the worker books it
    await page.goto(`/dashboard/${slug}/settings/channels`);
    await page.getByRole('button', { name: 'Simulate a booking' }).click();

    await expect(page.getByRole('status').filter({ hasText: /^Booking \d+ sent\./ })).toBeVisible();
    await expect.poll(async () => (await db.select().from(schema.reservation).where(and(eq(schema.reservation.propertyId, propertyId), eq(schema.reservation.source, 'ota')))).length, { timeout: 90_000 }).toBe(1);

    // On the tape chart, filtered to OTA bookings, with the OTA's name on it
    await page.goto(`/dashboard/${slug}/tape-chart?start=${TODAY}&days=7&view=list&source=ota`);

    await expect(page.getByRole('row').filter({ hasText: 'Booking.com' })).toBeVisible();
  });
});
