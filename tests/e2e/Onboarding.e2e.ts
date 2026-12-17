import { existsSync } from 'node:fs';
import { clerk, clerkSetup } from '@clerk/testing/playwright';
import { expect, test } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '@/models/Schema';

// Unit 7.2 E2E: an org admin goes from no property to a bookable one in the setup wizard alone: property
// details, a room type, its rooms, a base rate and the taxes review. Then tonight's availability sells the
// type on BAR at the wizard's price.
//
// Like TapeChart.e2e.ts it signs in a real Clerk test user, so it runs only with E2E_CLERK_USER_EMAIL,
// E2E_CLERK_USER_ID and E2E_CLERK_ORG_ID set. The user must be an *admin* of that Clerk organization, since only
// org admins create properties. Earlier runs leave properties behind: the group goes on the unlimited plan, and
// the properties already there count as set up, so the wizard starts with a new one.

for (const file of ['.env', '.env.local']) {
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
}
const USER_EMAIL = process.env.E2E_CLERK_USER_EMAIL;
const USER_ID = process.env.E2E_CLERK_USER_ID;
const ORG_ID = process.env.E2E_CLERK_ORG_ID;

test.describe('setup wizard', () => {
  // eslint-disable-next-line playwright/no-skipped-test -- runs only where a Clerk test user is configured
  test.skip(!USER_EMAIL || !USER_ID || !ORG_ID || !process.env.CLERK_SECRET_KEY, 'Set E2E_CLERK_USER_EMAIL, E2E_CLERK_USER_ID and E2E_CLERK_ORG_ID to run (see TapeChart.e2e.ts).');

  test.setTimeout(120_000);

  const slug = `e2e-setup-${Date.now().toString(36)}`;
  let pool: Pool;

  test.beforeAll(async () => {
    await clerkSetup();
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
    const db = drizzle({ client: pool, schema });
    await db.transaction(async (tx) => {
      // The insert starts the group's trial (Unit 7.1); the group plan then lifts the property limit
      await tx.insert(schema.organization).values({ id: ORG_ID!, name: 'E2E', clerkUpdatedAt: 0 }).onConflictDoNothing();
      await tx.insert(schema.orgMember).values({ orgId: ORG_ID!, userId: USER_ID!, clerkRole: 'org:admin', clerkMembershipId: `e2e_${USER_ID}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 }).onConflictDoNothing();
      await tx.update(schema.subscription).set({ planCode: 'group', status: 'active' }).where(eq(schema.subscription.orgId, ORG_ID!));
      await tx.update(schema.property).set({ onboardedAt: new Date() }).where(eq(schema.property.orgId, ORG_ID!));
    });
  });

  test.afterAll(async () => {
    await pool?.end();
  });

  test('takes a new property to bookable in one flow', async ({ page }) => {
    await page.goto('/');
    await clerk.signIn({ page, emailAddress: USER_EMAIL! });
    await page.evaluate(orgId => (window as unknown as { Clerk: { setActive: (p: { organization: string }) => Promise<void> } }).Clerk.setActive({ organization: orgId }), ORG_ID!);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/dashboard/setup');

    // 1. Property details
    await expect(page.getByRole('heading', { name: 'Property details' })).toBeVisible();

    await page.getByLabel('Property name').fill('E2E Setup Inn');
    await page.getByLabel('Web address').fill(slug);
    await page.getByRole('button', { name: 'Create property' }).click();

    // 2. Room types: the wizard resumes at the first open step
    await expect(page.getByRole('heading', { name: 'Room types' })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`property=${slug}`));

    await page.getByLabel('Code').fill('DLX');
    await page.getByLabel('Name').fill('Deluxe Double');
    await page.getByRole('button', { name: 'Add room type' }).click();

    await expect(page.getByRole('cell', { name: 'Deluxe Double' })).toBeVisible();

    await page.getByRole('link', { name: 'Continue' }).click();

    // 3. Rooms
    await expect(page.getByRole('heading', { name: 'Rooms', exact: true })).toBeVisible();

    await page.getByLabel('From').fill('101');
    await page.getByLabel('To', { exact: true }).fill('103');
    await page.getByRole('button', { name: 'Add rooms' }).click();

    await expect(page.getByRole('cell', { name: '101, 102, 103' })).toBeVisible();

    await page.getByRole('link', { name: 'Continue' }).click();

    // 4. Base rate
    await expect(page.getByRole('heading', { name: 'Base rate' })).toBeVisible();

    await page.getByLabel('DLX · Deluxe Double').fill('4500');
    await page.getByRole('button', { name: 'Save prices and continue' }).click();

    // 5. Taxes review
    await expect(page.getByRole('heading', { name: 'Taxes', exact: true })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'VAT', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Taxes are right, finish setup' }).click();

    // Done, and bookable: tonight's availability sells DLX on BAR at the wizard's price
    await expect(page.getByRole('heading', { name: 'Ready for bookings' })).toBeVisible();

    await page.goto(`/dashboard/${slug}/availability`);

    await expect(page.getByRole('cell', { name: '4,500', exact: true }).first()).toBeVisible();
  });
});
