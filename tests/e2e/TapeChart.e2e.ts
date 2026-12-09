import { existsSync } from 'node:fs';
import { clerk, clerkSetup } from '@clerk/testing/playwright';
import { expect, test } from '@playwright/test';
import { and, eq, isNull } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '@/models/Schema';

// Unit 2.6 E2E: a front office manager drags an unassigned stay onto a room on the tape chart, and the
// room holds it after a reload.
//
// It signs in a real Clerk user, so it runs only when a test user exists in the Clerk *development*
// instance, as a member of a test organization:
//   E2E_CLERK_USER_EMAIL  the test user's email (Clerk signs it in with a ticket; no password)
//   E2E_CLERK_USER_ID     its user id (user_…)
//   E2E_CLERK_ORG_ID      the organization it belongs to (org_…)
// with CLERK_SECRET_KEY and NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY in .env / .env.local, as for `npm run dev`.
// The test seeds its own property (a fresh slug each run) in the app's database through DATABASE_URL.

for (const file of ['.env', '.env.local']) {
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
}
const USER_EMAIL = process.env.E2E_CLERK_USER_EMAIL;
const USER_ID = process.env.E2E_CLERK_USER_ID;
const ORG_ID = process.env.E2E_CLERK_ORG_ID;
const BUSINESS_DATE = '2026-12-07';

test.describe('tape chart', () => {
  // eslint-disable-next-line playwright/no-skipped-test -- runs only where a Clerk test user is configured
  test.skip(!USER_EMAIL || !USER_ID || !ORG_ID || !process.env.CLERK_SECRET_KEY, 'Set E2E_CLERK_USER_EMAIL, E2E_CLERK_USER_ID and E2E_CLERK_ORG_ID to run (see the comment at the top).');

  const slug = `e2e-${Date.now().toString(36)}`;
  let pool: Pool;
  let reservationId = '';

  test.beforeAll(async () => {
    await clerkSetup();
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    const db = drizzle({ client: pool, schema });
    // DATABASE_URL connects as the tables' owner, so row-level security (enabled, not forced: ADR-004)
    // doesn't apply to the seed
    await db.transaction(async (tx) => {
      await tx.insert(schema.organization).values({ id: ORG_ID!, name: 'E2E', clerkUpdatedAt: 0 }).onConflictDoNothing();
      await tx.insert(schema.orgMember).values({ orgId: ORG_ID!, userId: USER_ID!, clerkRole: 'org:member', clerkMembershipId: `e2e_${USER_ID}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 }).onConflictDoNothing();
      const [p] = await tx.insert(schema.property).values({ orgId: ORG_ID!, slug, name: 'E2E Lakeside', currentBusinessDate: BUSINESS_DATE }).returning({ id: schema.property.id });
      const propertyId = p!.id;
      await tx.insert(schema.propertyMember).values({ orgId: ORG_ID!, propertyId, userId: USER_ID!, role: 'front_office_manager', grantedBy: 'e2e' });
      const [type] = await tx.insert(schema.roomType).values({ orgId: ORG_ID!, propertyId, code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2 }).returning({ id: schema.roomType.id });
      await tx.insert(schema.room).values(['101', '102'].map(number => ({ orgId: ORG_ID!, propertyId, roomTypeId: type!.id, number, hkStatus: 'inspected' as const })));
      const [plan] = await tx.insert(schema.ratePlan).values({ orgId: ORG_ID!, propertyId, code: 'BAR', name: 'BAR', cancellationPolicy: { type: 'non_refundable' } }).returning({ id: schema.ratePlan.id });
      const [g] = await tx.insert(schema.guest).values({ orgId: ORG_ID!, firstName: 'Kiran', lastName: 'Bista' }).returning({ id: schema.guest.id });
      const [r] = await tx.insert(schema.reservation).values({ orgId: ORG_ID!, propertyId, confirmationNo: 'E2E-000001', guestId: g!.id, roomTypeId: type!.id, ratePlanId: plan!.id, arrival: BUSINESS_DATE, departure: '2026-12-09', adults: 2, source: 'phone' }).returning({ id: schema.reservation.id });
      reservationId = r!.id;
    });
  });

  test.afterAll(async () => {
    await pool?.end();
  });

  test('assigns a stay to a room by dragging it', async ({ page }) => {
    await page.goto('/');
    await clerk.signIn({ page, emailAddress: USER_EMAIL! });
    await page.evaluate(orgId => (window as unknown as { Clerk: { setActive: (p: { organization: string }) => Promise<void> } }).Clerk.setActive({ organization: orgId }), ORG_ID!);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/dashboard/${slug}/tape-chart?days=7`);

    const stay = page.getByRole('group', { name: 'DLX stays without a room' }).getByRole('button', { name: /E2E-000001/ });
    const room = page.getByRole('group', { name: 'Room 101, Inspected' });
    const from = (await stay.boundingBox())!;
    const to = (await room.boundingBox())!;
    await page.mouse.move(from.x + 20, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 20, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();

    await expect(page.getByRole('status')).toHaveText('E2E-000001 moved to room 101.');

    await page.reload();

    await expect(page.getByRole('group', { name: 'Room 101, Inspected' }).getByRole('button', { name: /E2E-000001/ })).toBeVisible();

    const holds = await drizzle({ client: pool, schema }).select({ start: schema.roomAssignment.startDate, end: schema.roomAssignment.endDate }).from(schema.roomAssignment).where(and(eq(schema.roomAssignment.reservationId, reservationId), isNull(schema.roomAssignment.releasedAt)));

    expect(holds).toEqual([{ start: BUSINESS_DATE, end: '2026-12-09' }]);
  });
});
