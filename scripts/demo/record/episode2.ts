// Episode 2, "दुई दिन कि २ गते?" (docs/sales/video-series.md §7): the StayFlo half, in the English interface and
// dark mode, recorded as the owner's account like Episode 1. Run it on a fresh seed, the day of the seed or the
// day after: the seed puts the agency's two-day training nine and ten days ahead. Clips land in
// docs/sales/video/clips/:
//
//   ep2-01-event       the training: both days in Everest Hall, classroom layout, from the venue calendar
//   ep2-02-clash       a pasni on the training's second day: saved as an enquiry, it shows the clash
//   ep2-03-meals       the event order sheet: BS and AD dates, the veg and chicken lunches for the kitchen
//   ep2-04-group       the agency's 20 held rooms, 16 used, and the 4 unused released back on sale
//   ep2-05-estimate    hall, meals, tea and extras on one estimate, and the rooms' group linked to it
//   ep2-06-quotation   the quotation for the agency, with its PAN and both calendars
//
//   npx tsx scripts/demo/record/episode2.ts      (or sh scripts/demo/record/take-episode.sh 2)

import type { Locator, Page } from '@playwright/test';
import { click, open, pointAt, record, scroll, settle, url } from './recorder';

const shift = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
// The seed's day(n) is today (Kathmandu) + n - 4; the training is on day(12) and day(13)
const TODAY = process.env.EP2_TODAY || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(new Date());
const DAY_ONE = shift(TODAY, 8);
const DAY_TWO = shift(TODAY, 9);

/** As in episode3.ts: a missed refresh after an action spoils the take, so it stops and the take script retries. */
async function landed(what: string, target: Locator, state: 'visible' | 'detached') {
  await target.waitFor({ state, timeout: 10_000 }).catch(() => {
    throw new Error(`STALLED: the page missed its refresh after ${what}; reseed and retake`);
  });
}

/** Types into a field at a human pace, so the viewer sees it written. */
async function type(page: Page, field: Locator, text: string) {
  await click(page, field, 200);
  await field.pressSequentially(text, { delay: 90 });
}

async function main() {
  const { browser, page } = await open({ user: 'thapa' });
  let clip;
  // EP2_ONLY=3,5 records only those scenes (for retakes while working on one)
  const want = (n: number) => !process.env.EP2_ONLY || process.env.EP2_ONLY.split(',').includes(String(n));
  await page.goto(url('en', '/events?view=list'));
  await settle(page, 1000);
  const eventHref = await page.getByRole('link', { name: /Leadership Training/ }).first().getAttribute('href');
  if (!eventHref) {
    throw new Error('no link to the training');
  }

  if (want(1)) {
    // 1. Both days of the training, on the venue calendar and in the event
    await page.goto(url('en', `/events?start=${shift(DAY_ONE, -2)}`));
    await settle(page, 1500);
    await page.mouse.move(900, 250);
    clip = await record(page, 'ep2-01-event');
    await page.waitForTimeout(1000);
    const training = page.getByRole('link', { name: /Leadership Training/ });
    await pointAt(page, training.first(), 1200);
    await pointAt(page, training.nth(1), 1200);
    await click(page, training.first(), 300);
    await page.getByRole('heading', { name: /Leadership Training/ }).waitFor();
    await settle(page, 1200);
    const days = page.getByRole('heading', { name: 'Days and sessions' });
    await days.scrollIntoViewIfNeeded();
    await page.mouse.wheel(0, -120);
    await page.waitForTimeout(900);
    await pointAt(page, page.locator('#e-day-0-date'), 1300);
    await pointAt(page, page.locator('#e-day-1-date'), 1300);
    await pointAt(page, page.locator('#e-day-0-s0-layout'), 1500);
    await clip.stop();
  }

  if (want(2)) {
    // 2. A pasni on the second day: the enquiry shows the hall is taken
    await page.goto(url('en', '/events/new'));
    await settle(page, 1500);
    await page.mouse.move(900, 250);
    clip = await record(page, 'ep2-02-clash');
    await page.waitForTimeout(600);
    await type(page, page.locator('#e-name'), 'Shrestha family Pasni');
    await click(page, page.locator('#e-type'), 200);
    await page.locator('#e-type').selectOption('party');
    await type(page, page.locator('#e-organiser'), 'Shrestha family');
    await type(page, page.locator('#e-contact'), 'Sunita Shrestha');
    await page.locator('#e-day-0-date').scrollIntoViewIfNeeded();
    await page.waitForTimeout(400);
    await type(page, page.locator('#e-day-0-expected'), '80');
    await type(page, page.locator('#e-day-0-guaranteed'), '70');
    await click(page, page.locator('#e-day-0-date'), 200);
    await page.locator('#e-day-0-date').fill(DAY_TWO);
    await page.waitForTimeout(500);
    await click(page, page.locator('#e-day-0-s0-layout'), 200);
    await page.locator('#e-day-0-s0-layout').selectOption('banquet');
    await page.waitForTimeout(500);
    const create = page.getByRole('button', { name: 'Create enquiry' });
    await create.scrollIntoViewIfNeeded();
    await click(page, create, 300);
    const warning = page.getByText(/overlaps event 3/);
    await landed('creating the enquiry', warning, 'visible');
    await warning.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await pointAt(page, warning, 2400);
    // Confirming it is refused: two confirmed events can't share the hall
    await click(page, page.getByRole('button', { name: 'Confirm' }), 300);
    const refused = page.getByText(/is booked by confirmed event 3/);
    await landed('confirming the enquiry', refused, 'visible');
    await page.waitForTimeout(400);
    await pointAt(page, refused, 3000);
    await clip.stop();
  }

  if (want(3)) {
    // 3. The order sheet the kitchen gets
    await page.goto(`${eventHref}/order-sheet`);
    await settle(page, 1500);
    await page.mouse.move(900, 250);
    clip = await record(page, 'ep2-03-meals');
    await page.waitForTimeout(1000);
    await pointAt(page, page.getByText(/Poush 2083/).first(), 1600);
    await pointAt(page, page.getByRole('cell', { name: 'Classroom' }).first(), 1200);
    await pointAt(page, page.getByRole('cell', { name: 'Vegetarian' }).first(), 1600);
    await pointAt(page, page.getByRole('cell', { name: 'Working Lunch (chicken)' }).first(), 1400);
    await clip.stop();
  }

  if (want(4)) {
    // 4. The agency's held rooms: 16 of 20 used, the rest released
    await page.goto(url('en', '/groups'));
    await settle(page, 1000);
    await page.getByRole('link', { name: 'Ghumfir Travels training group' }).click();
    await page.getByRole('heading', { name: 'Ghumfir Travels training group' }).waitFor();
    await settle(page, 1500);
    await page.mouse.move(900, 250);
    clip = await record(page, 'ep2-04-group');
    await page.waitForTimeout(800);
    await pointAt(page, page.getByText(/Rooms for the guests of event 3/), 1200);
    await pointAt(page, page.getByText('16/20').first(), 1600);
    await pointAt(page, page.getByText('Cut-off date').first(), 1400);
    await click(page, page.getByRole('button', { name: 'Release rooms' }), 900);
    const sheet = page.getByRole('dialog');
    await pointAt(page, sheet.getByText(/go back on sale\./), 1800);
    await click(page, sheet.getByRole('button', { name: 'Release rooms' }), 300);
    await landed('releasing the rooms', sheet, 'detached');
    await page.waitForTimeout(800);
    await pointAt(page, page.getByText(/went back on sale/).first(), 2000);
    await clip.stop();
  }

  if (want(5)) {
    // 5. Hall, meals and extras on one estimate, the group linked
    await page.goto(eventHref);
    await settle(page, 1500);
    await page.mouse.move(900, 250);
    clip = await record(page, 'ep2-05-estimate');
    await page.waitForTimeout(800);
    await pointAt(page, page.getByText(/Hire · Everest Hall/).first(), 1100);
    await pointAt(page, page.getByText(/Meal · Working Lunch \(chicken\)/).first(), 1100);
    await pointAt(page, page.getByText(/Package · Tea/).first(), 1100);
    await pointAt(page, page.getByText('Total', { exact: true }).first(), 1500);
    const group = page.locator('#event-group');
    await group.scrollIntoViewIfNeeded();
    await page.waitForTimeout(600);
    await pointAt(page, page.getByText('Ghumfir Travels training group').first(), 2200);
    await clip.stop();
  }

  if (want(6)) {
    // 6. The quotation for the agency
    await page.goto(`${eventHref}/quotation`);
    await settle(page, 1500);
    await page.mouse.move(900, 250);
    clip = await record(page, 'ep2-06-quotation');
    await page.waitForTimeout(800);
    await pointAt(page, page.getByText('Ghumfir Travels').first(), 1200);
    await pointAt(page, page.getByText(/24 Poush 2083/).first(), 1300);
    await scroll(page, 600, 1400);
    await pointAt(page, page.getByText('Total').last(), 1800);
    await clip.stop();
  }

  await browser.close();
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
