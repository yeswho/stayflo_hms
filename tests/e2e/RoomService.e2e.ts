import { existsSync } from 'node:fs';
import { clerk, clerkSetup } from '@clerk/testing/playwright';
import { expect, test } from '@playwright/test';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '@/models/Schema';

// Unit 5.7 E2E, room service from the guest's phone to the folio: a general manager checks a guest in,
// the guest scans the room's QR code, confirms the stay with their last name and orders; the kitchen
// starts and finishes it, the waiter delivers it, and the folio carries FOOD 1,000 / 100 / 143.
//
// Signs in a real Clerk test user like FrontDesk.e2e.ts, so it runs only with E2E_CLERK_USER_EMAIL,
// E2E_CLERK_USER_ID and E2E_CLERK_ORG_ID set (see TapeChart.e2e.ts). Guest sessions are signed with a key
// derived from ENCRYPTION_KEY, which the app server must also have.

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

test.describe('room service', () => {
  // eslint-disable-next-line playwright/no-skipped-test -- runs only where a Clerk test user and a key are configured
  test.skip(!USER_EMAIL || !USER_ID || !ORG_ID || !process.env.CLERK_SECRET_KEY || !process.env.ENCRYPTION_KEY, 'Set E2E_CLERK_USER_EMAIL, E2E_CLERK_USER_ID, E2E_CLERK_ORG_ID and ENCRYPTION_KEY to run.');

  test.setTimeout(120_000);

  const slug = `e2e-rs-${Date.now().toString(36)}`;
  let pool: Pool;
  let propertyId = '';

  test.beforeAll(async () => {
    await clerkSetup();
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    const db = drizzle({ client: pool, schema });
    await db.transaction(async (tx) => {
      await tx.insert(schema.organization).values({ id: ORG_ID!, name: 'E2E', clerkUpdatedAt: 0 }).onConflictDoNothing();
      await tx.insert(schema.orgMember).values({ orgId: ORG_ID!, userId: USER_ID!, clerkRole: 'org:member', clerkMembershipId: `e2e_${USER_ID}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 }).onConflictDoNothing();
      const [p] = await tx.insert(schema.property).values({ orgId: ORG_ID!, slug, name: 'E2E Room Service', currentBusinessDate: BUSINESS_DATE }).returning({ id: schema.property.id });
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
  });

  test.afterAll(async () => {
    await pool?.end();
  });

  test('a guest orders from the room QR, the kitchen cooks it, the waiter delivers it, the folio bills it', async ({ page, browser }) => {
    await page.goto('/');
    await clerk.signIn({ page, emailAddress: USER_EMAIL! });
    await page.evaluate(orgId => (window as unknown as { Clerk: { setActive: (p: { organization: string }) => Promise<void> } }).Clerk.setActive({ organization: orgId }), ORG_ID!);
    await page.setViewportSize({ width: 1440, height: 900 });

    // Charge codes and taxes (FOOD: service charge 10 %, VAT 13 %), then one dish on the menu
    await page.goto(`/dashboard/${slug}/settings/accounting`);
    await page.getByRole('button', { name: 'Add the standard setup' }).click();

    await expect(page.getByRole('status')).toHaveText('Standard setup added. Quotes now include taxes.');

    const db = drizzle({ client: pool, schema });
    await db.transaction(async (tx) => {
      const [food] = await tx.select({ id: schema.chargeCode.id }).from(schema.chargeCode).where(and(eq(schema.chargeCode.propertyId, propertyId), eq(schema.chargeCode.code, 'FOOD')));
      const [mains] = await tx.insert(schema.menuCategory).values({ orgId: ORG_ID!, propertyId, name: 'Mains' }).returning({ id: schema.menuCategory.id });
      await tx.insert(schema.menuItem).values({ orgId: ORG_ID!, propertyId, categoryId: mains!.id, name: 'Thakali set', chargeCodeId: food!.id, priceMinor: 1_000_00n, currency: 'NPR' });
    });

    // Book tonight, assign room 101 and check in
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

    // The guest's phone: no StayFlo session, only the room's code
    const [qr] = await db
      .select({ token: schema.roomQr.token })
      .from(schema.roomQr)
      .innerJoin(schema.room, eq(schema.room.id, schema.roomQr.roomId))
      .where(and(eq(schema.room.propertyId, propertyId), eq(schema.room.number, '101')));
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const guest = await phone.newPage();
    await guest.goto(`/r/${qr!.token}`);
    await guest.getByLabel('Last name').fill('bista');
    await guest.getByRole('button', { name: 'Continue' }).click();
    await guest.getByRole('button', { name: 'Add Thakali set' }).click();
    await guest.getByLabel('Note for the order').fill('Knock softly');
    await guest.getByRole('button', { name: 'Place order' }).click();

    await expect(guest.getByRole('status')).toHaveText('Order KOT 1 is with the kitchen.');
    await expect(guest.getByText('Received')).toBeVisible();

    // The kitchen starts and finishes it
    await page.goto(`/dashboard/${slug}/kitchen`);
    const ticket = page.getByRole('article', { name: /KOT 1/ });

    await expect(ticket).toContainText('Order note: Knock softly');

    await ticket.getByRole('button', { name: 'Start' }).click();
    await page.getByRole('region', { name: /Preparing/ }).getByRole('button', { name: 'Ready' }).click();

    await expect(page.getByRole('region', { name: /Ready for pickup/ })).toContainText('Waiting for the waiter');

    // The waiter takes it up
    await page.goto(`/dashboard/${slug}/waiter`);
    await page.getByRole('button', { name: 'Delivered to room 101' }).click();

    await expect(page.getByRole('status')).toHaveText('KOT 1 delivered and billed to room 101.');

    // The guest sees it delivered; the folio carries the order with its taxes
    await guest.reload();

    await expect(guest.getByText('Delivered')).toBeVisible();

    await phone.close();
    const lines = await db
      .select({ kind: schema.folioPosting.kind, amount: schema.folioPosting.amountMinor })
      .from(schema.folioPosting)
      .where(and(eq(schema.folioPosting.propertyId, propertyId), eq(schema.folioPosting.source, 'restaurant')));

    expect(lines.map(l => [l.kind, l.amount]).sort()).toEqual([['charge', 1_000_00n], ['tax', 100_00n], ['tax', 143_00n]].sort());
  });
});
