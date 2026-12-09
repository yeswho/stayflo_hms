import { existsSync } from 'node:fs';
import { clerk, clerkSetup } from '@clerk/testing/playwright';
import { expect, test } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '@/models/Schema';

// Unit 2.8 E2E, the front desk's day: a front office manager books a stay for today on the booking page,
// assigns it a room and checks the guest in from the property home, then checks them out early.
//
// Like TapeChart.e2e.ts it signs in a real Clerk test user, so it runs only with E2E_CLERK_USER_EMAIL,
// E2E_CLERK_USER_ID and E2E_CLERK_ORG_ID set (see that file). It seeds its own property in DATABASE_URL.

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

test.describe('front desk', () => {
  // eslint-disable-next-line playwright/no-skipped-test -- runs only where a Clerk test user is configured
  test.skip(!USER_EMAIL || !USER_ID || !ORG_ID || !process.env.CLERK_SECRET_KEY, 'Set E2E_CLERK_USER_EMAIL, E2E_CLERK_USER_ID and E2E_CLERK_ORG_ID to run (see TapeChart.e2e.ts).');

  const slug = `e2e-fd-${Date.now().toString(36)}`;
  let pool: Pool;
  let roomId = '';

  test.beforeAll(async () => {
    await clerkSetup();
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    const db = drizzle({ client: pool, schema });
    await db.transaction(async (tx) => {
      await tx.insert(schema.organization).values({ id: ORG_ID!, name: 'E2E', clerkUpdatedAt: 0 }).onConflictDoNothing();
      await tx.insert(schema.orgMember).values({ orgId: ORG_ID!, userId: USER_ID!, clerkRole: 'org:member', clerkMembershipId: `e2e_${USER_ID}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 }).onConflictDoNothing();
      const [p] = await tx.insert(schema.property).values({ orgId: ORG_ID!, slug, name: 'E2E Front Desk', currentBusinessDate: BUSINESS_DATE }).returning({ id: schema.property.id });
      const propertyId = p!.id;
      await tx.insert(schema.propertyMember).values({ orgId: ORG_ID!, propertyId, userId: USER_ID!, role: 'front_office_manager', grantedBy: 'e2e' });
      const [type] = await tx.insert(schema.roomType).values({ orgId: ORG_ID!, propertyId, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: schema.roomType.id });
      const [r] = await tx.insert(schema.room).values({ orgId: ORG_ID!, propertyId, roomTypeId: type!.id, number: '101', hkStatus: 'inspected' }).returning({ id: schema.room.id });
      roomId = r!.id;
      await tx.insert(schema.roomTypeInventory).values(Array.from({ length: 5 }, (_, i) => ({ orgId: ORG_ID!, propertyId, roomTypeId: type!.id, stayDate: day(i), physical: 1 })));
      const [plan] = await tx.insert(schema.ratePlan).values({ orgId: ORG_ID!, propertyId, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: schema.ratePlan.id });
      await tx.insert(schema.ratePrice).values(Array.from({ length: 5 }, (_, i) => ({ orgId: ORG_ID!, propertyId, ratePlanId: plan!.id, roomTypeId: type!.id, stayDate: day(i), amountMinor: 5_000_00n })));
      await tx.insert(schema.guest).values({ orgId: ORG_ID!, firstName: 'Kiran', lastName: 'Bista', nationality: 'NP' });
    });
  });

  test.afterAll(async () => {
    await pool?.end();
  });

  test('books, assigns, checks in and checks out a stay', async ({ page }) => {
    await page.goto('/');
    await clerk.signIn({ page, emailAddress: USER_EMAIL! });
    await page.evaluate(orgId => (window as unknown as { Clerk: { setActive: (p: { organization: string }) => Promise<void> } }).Clerk.setActive({ organization: orgId }), ORG_ID!);
    await page.setViewportSize({ width: 1440, height: 900 });

    // Book: two nights from today, on the booking page
    await page.goto(`/dashboard/${slug}/reservations/new?arrival=${BUSINESS_DATE}&departure=${day(2)}&adults=2`);
    await page.getByRole('button', { name: 'Select DLX BAR' }).click();
    await page.getByRole('combobox', { name: 'Find a guest' }).fill('Bista');
    await page.getByRole('option', { name: /Kiran Bista/ }).click();
    await page.getByRole('button', { name: 'Book' }).click();
    await page.waitForURL(/\/reservations\/[0-9a-f-]{36}$/);

    // Assign: the home page offers the arrivals without a room
    await page.goto(`/dashboard/${slug}`);
    const arrivals = page.getByRole('table', { name: 'Arrivals' });

    await expect(arrivals.getByRole('row', { name: /Kiran Bista/ })).toContainText('Not assigned');

    await page.getByRole('button', { name: 'Assign 1 room' }).click();

    await expect(page.getByRole('status')).toHaveText('Assigned 1 room.');
    await expect(arrivals.getByRole('row', { name: /Kiran Bista/ })).toContainText('101');

    // Check in to the assigned room
    await arrivals.getByRole('button', { name: 'Check in Kiran Bista' }).click();
    await page.getByLabel('Purpose of visit').fill('Holiday');
    await page.getByRole('button', { name: 'Check in to room 101' }).click();

    await expect(page.getByRole('status')).toHaveText('Checked in to room 101.');
    await expect(arrivals.getByRole('row', { name: /Kiran Bista/ })).toContainText('Checked in');

    // Check out a night early, from the guests in the house
    await page.getByRole('table', { name: 'In house' }).getByRole('button', { name: 'Check out Kiran Bista' }).click();

    await expect(page.getByText(/Leaving 1 night early/)).toBeVisible();

    await page.getByRole('dialog').getByRole('button', { name: 'Check out' }).click();

    await expect(page.getByRole('status')).toHaveText('Checked out.');
    await expect(page.getByRole('table', { name: 'Departures' }).getByRole('row', { name: /Kiran Bista/ })).toContainText('Checked out');

    const db = drizzle({ client: pool, schema });
    const [stay] = await db.select({ status: schema.reservation.status, departure: schema.reservation.departure }).from(schema.reservation).where(eq(schema.reservation.propertyId, (await db.select({ id: schema.property.id }).from(schema.property).where(eq(schema.property.slug, slug)))[0]!.id));
    const [room] = await db.select({ hk: schema.room.hkStatus }).from(schema.room).where(eq(schema.room.id, roomId));

    expect(stay).toEqual({ status: 'checked_out', departure: day(1) });
    expect(room!.hk).toBe('dirty');
  });
});
