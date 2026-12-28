import { expect, test } from '@playwright/test';
import { and, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from '@/models/Schema';

// Unit 10.3 E2E: a guest books a stay on the hotel's own site, with no account. They pick a room on the
// dates-and-prices page, fill in the checkout, pay on the fake gateway's page, land on their booking's page
// (confirmed), then cancel it there. The database shows the OTAs told (ari.changed) and the emails queued.
// The server runs with SITE_DOMAIN=localhost:<port> and PAYMENTS_FAKE=1 (playwright.config.ts).

const PORT = process.env.PORT ?? '3008';
const TODAY = '2026-12-07';
const NIGHTS = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13'];

test.describe('Booking on the hotel website', () => {
  test.setTimeout(120_000);

  let pool: Pool;
  let slug = '';
  let orgId = '';
  let propertyId = '';

  test.beforeAll(async () => {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
    const db = drizzle({ client: pool, schema });
    const tag = Date.now().toString(36);
    slug = `e2e-web-${tag}`;
    orgId = `org_e2eweb${tag}`;
    await db.transaction(async (tx) => {
      await tx.insert(schema.organization).values({ id: orgId, name: 'E2E Web', clerkUpdatedAt: 0 });
      const [p] = await tx.insert(schema.property).values({ orgId, slug, name: 'Lakeside E2E', currentBusinessDate: TODAY, address: { line1: 'Lakeside Road', city: 'Pokhara', district: 'Kaski' } }).returning({ id: schema.property.id });
      propertyId = p!.id;
      const [dlx] = await tx.insert(schema.roomType).values({ orgId, propertyId, code: 'DLX', name: 'Deluxe lake view', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3 }).returning({ id: schema.roomType.id });
      await tx.insert(schema.roomTypeInventory).values(NIGHTS.map(stayDate => ({ orgId, propertyId, roomTypeId: dlx!.id, stayDate, physical: 2 })));
      const [web] = await tx.insert(schema.ratePlan).values({ orgId, propertyId, code: 'WEB', name: 'Web rate', bookableOnline: true, taxInclusive: true, cancellationPolicy: { type: 'free_until', before: { value: 1, unit: 'days' }, fee: { type: 'first_night' } } }).returning({ id: schema.ratePlan.id });
      await tx.insert(schema.ratePrice).values(NIGHTS.map(stayDate => ({ orgId, propertyId, ratePlanId: web!.id, roomTypeId: dlx!.id, stayDate, amountMinor: 5_000_00n })));
      await tx.insert(schema.website).values({ orgId, propertyId, slug, content: { version: 1 }, published: true, publishedAt: new Date(), publishedTemplate: 'classic', publishedContent: { version: 1 }, updatedBy: 'e2e' });
      await tx.insert(schema.paymentGateway).values({ orgId, propertyId, provider: 'fake', enabled: true, updatedBy: 'e2e' });
    });
  });

  test.afterAll(async () => {
    await pool?.end();
  });

  test('finds, pays for and cancels a stay; the OTAs and the guest\'s inbox hear of each', async ({ page }) => {
    const db = drizzle({ client: pool, schema });
    const site = `http://${slug}.localhost:${PORT}`;
    await page.setViewportSize({ width: 1280, height: 900 });

    // Dates and prices → Book
    await page.goto(`${site}/availability?arrival=2026-12-09&departure=2026-12-11&adults=2&children=0`);
    await page.getByRole('link', { name: 'Book' }).first().click();

    await expect(page.getByRole('heading', { name: 'Book your stay' })).toBeVisible();
    await expect(page.getByText('NPR 10,000.00').first()).toBeVisible();

    // Checkout
    await page.getByLabel('First name').fill('Asha');
    await page.getByLabel('Last name').fill('Gurung');
    await page.getByLabel('Email').fill('asha@example.com');
    await page.getByLabel('Phone').fill('9800000000');
    await page.getByRole('radio', { name: /Test gateway/ }).check();
    await page.getByRole('checkbox', { name: /I accept/ }).check();
    await page.getByRole('button', { name: /Book and pay/ }).click();

    // The fake gateway's page, then back to the booking's own page
    await expect(page.getByRole('heading', { name: 'Test gateway' })).toBeVisible();

    const [booked] = await db.select().from(schema.reservation).where(eq(schema.reservation.orgId, orgId));

    expect(booked).toMatchObject({ source: 'direct', status: 'confirmed', contactLanguage: 'en' });
    expect(booked!.holdExpiresAt).not.toBeNull();

    await page.getByRole('button', { name: 'Pay' }).click();

    await expect(page.getByRole('heading', { name: 'Your booking is confirmed' })).toBeVisible();
    expect(new URL(page.url()).host).toBe(`${slug}.localhost:${PORT}`);
    await expect(page.getByText(`Confirmation ${booked!.confirmationNo}`)).toBeVisible();

    const [confirmed] = await db.select().from(schema.reservation).where(eq(schema.reservation.id, booked!.id));

    expect(confirmed).toMatchObject({ holdExpiresAt: null, guarantee: 'deposit' });

    const outbox = async (topic: string) => db.select().from(schema.outbox).where(and(eq(schema.outbox.orgId, orgId), eq(schema.outbox.topic, topic)));

    expect(await outbox('ari.changed')).toHaveLength(1);
    expect((await outbox('notification.email')).map(row => (row.payload as { kind: string }).kind)).toEqual(['booking_confirmed']);

    // Cancel on the booking's page: free under the plan's policy, the paid amount refunded
    await page.getByRole('button', { name: 'Cancel booking' }).click();
    await page.getByRole('button', { name: 'Yes, cancel it' }).click();

    await expect(page.getByRole('heading', { name: 'Your booking is cancelled' })).toBeVisible();
    expect(await outbox('ari.changed')).toHaveLength(2);
    expect(await outbox('booking.refund')).toHaveLength(1);
    expect((await outbox('notification.email')).map(row => (row.payload as { kind: string }).kind).sort()).toEqual(['booking_cancelled', 'booking_confirmed']);
  });
});
