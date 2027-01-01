// Episode 1, "२०४ त बुक भइसक्यो!" (docs/sales/video-series.md §7): the StayFlo half, in the English interface and
// dark mode (the episode's captions and story are Nepali; the app on screen is English). Recorded as the owner's
// account, which can do everything the scenes need (the demo's Bikash is the night auditor; no screen shows who
// is signed in). Run it on a fresh seed, the day of the seed or the day after. Clips land in
// docs/sales/video/clips/:
//
//   ep1-01-tape-chart   the Beckers' Booking.com booking already sitting on room 204, then only OTA stays
//   ep1-02-walk-in      a walk-in: 204 is offered as taken, a clean room is chosen and the guest checked in
//   ep1-03-folio        room 311's folio: dinner and laundry on the bill, each with service charge and VAT
//   ep1-04-invoice      an 8-digit PAN refused, corrected, and the invoice issued under the next number
//   ep1-05-payments     every payment of the day by method, from the reports
//   ep1-06-dirty-room   the room picker showing 108 still dirty
//
//   npx tsx scripts/demo/record/episode1.ts      (or sh scripts/demo/record/take-episode.sh 1)

import type { Locator, Page } from '@playwright/test';
import { click, open, pointAt, record, scroll, settle, url } from './recorder';

// The seed leaves yesterday (Kathmandu) as the open business date
const shift = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const BUSINESS_DAY = process.env.EP1_DAY || shift(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(new Date()), -1);

/** As in episode3.ts: a missed refresh after an action spoils the take, so it stops and the take script retries. */
async function landed(what: string, target: Locator, state: 'visible' | 'detached') {
  await target.waitFor({ state, timeout: 10_000 }).catch(() => {
    throw new Error(`STALLED: the page missed its refresh after ${what}; reseed and retake`);
  });
}

/** Types into a field at a human pace, so the viewer sees it written. */
async function type(page: Page, field: Locator, text: string) {
  await click(page, field, 200);
  await field.pressSequentially(text, { delay: 110 });
}

/** On the walk-in page: picks a plan, finds a returning guest (seeded, left on the 29th) and opens the room picker. */
async function walkInPicker(page: Page, planIndex: number, search: string, name: string) {
  await click(page, page.getByRole('button', { name: 'Select' }).nth(planIndex), 500);
  await type(page, page.getByPlaceholder('Name, phone or email'), search);
  const guest = page.getByText(name).first();
  await guest.waitFor();
  await click(page, guest, 500);
  await click(page, page.getByRole('button', { name: 'Choose a room and check in' }), 900);
  return page.getByRole('dialog');
}

async function main() {
  const { browser, page } = await open({ user: 'thapa' });
  await page.goto(url('en', '/tape-chart'));
  await settle(page, 1500);
  await page.mouse.move(900, 250);
  let clip;

  // 1. The online booking is already on the chart
  clip = await record(page, 'ep1-01-tape-chart');
  await page.waitForTimeout(1200);
  // A stay's bar can be dragged, so it is clicked the plain way (the pointer is already on it)
  const becker = page.getByText('Lukas Becker').first();
  await pointAt(page, becker, 300);
  await becker.click();
  await page.waitForTimeout(400);
  await pointAt(page, page.getByText('Booking.com').first(), 2600);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  await click(page, page.getByRole('combobox').first(), 300);
  await page.getByRole('combobox').first().selectOption('ota');
  await settle(page, 600);
  await pointAt(page, page.getByText('Lukas Becker').first(), 2200);
  await clip.stop();

  // 2. A walk-in can't be given 204
  await page.goto(url('en', '/walk-in'));
  await settle(page, 1500);
  clip = await record(page, 'ep1-02-walk-in');
  await page.waitForTimeout(800);
  const picker = await walkInPicker(page, 0, 'Joshi', 'Manisha Joshi');
  await pointAt(page, picker.getByText('Taken by HIM-100037'), 2200);
  await pointAt(page, picker.getByText('Dirty').first(), 1200);
  await click(page, picker.getByText('215', { exact: true }), 700);
  await click(page, picker.getByRole('button', { name: 'Check in to room 215' }), 300);
  await landed('the walk-in check-in', picker, 'detached');
  await page.waitForTimeout(2000);
  await clip.stop();

  // 3. Room 311's folio
  await page.goto(url('en', '/tape-chart'));
  await settle(page, 1500);
  await page.getByText('Sarah Mitchell').first().click();
  await page.getByRole('link', { name: 'Open reservation' }).click();
  await settle(page, 1500);
  await page.mouse.move(900, 250);
  clip = await record(page, 'ep1-03-folio');
  await page.waitForTimeout(1000);
  await scroll(page, 700, 1600);
  await page.waitForTimeout(600);
  await pointAt(page, page.getByText(/Dal Bhat/).first(), 1800);
  await pointAt(page, page.getByText(/Laundry/).first(), 1800);
  await pointAt(page, page.getByText('VAT').first(), 1400);
  await clip.stop();

  // 4. A wrong PAN can't be invoiced
  clip = await record(page, 'ep1-04-invoice');
  await page.waitForTimeout(600);
  await click(page, page.getByRole('button', { name: 'Issue invoice' }).first(), 900);
  const sheet = page.getByRole('dialog');
  await type(page, sheet.locator('#inv-buyer'), 'Summit Trails Pvt. Ltd.');
  await type(page, sheet.locator('#inv-pan'), '60214567');
  const issue = sheet.getByRole('button', { name: 'Issue invoice' });
  await click(page, issue, 300);
  await pointAt(page, sheet.getByText('A PAN is 9 digits.'), 2000);
  await sheet.locator('#inv-pan').press('End');
  await sheet.locator('#inv-pan').pressSequentially('8', { delay: 200 });
  await page.waitForTimeout(700);
  await click(page, issue, 300);
  await landed('issuing the invoice', sheet, 'detached');
  await page.waitForTimeout(1200);
  await pointAt(page, page.getByRole('heading', { name: 'Invoices' }), 2500);
  await clip.stop();

  // 5. Every payment of the day, by method
  await page.goto(url('en', `/reports?report=payments&from=${BUSINESS_DAY}&to=${BUSINESS_DAY}`));
  await settle(page, 1500);
  await page.mouse.move(1000, 250);
  clip = await record(page, 'ep1-05-payments');
  await page.waitForTimeout(1500);
  await pointAt(page, page.getByRole('cell', { name: 'Other' }).first(), 1500);
  await pointAt(page, page.getByRole('cell', { name: 'Total' }).first(), 2000);
  await clip.stop();

  // 6. The desk can see a dirty room
  await page.goto(url('en', '/walk-in'));
  await settle(page, 1500);
  clip = await record(page, 'ep1-06-dirty-room');
  await page.waitForTimeout(600);
  // Standard Double, the room type of 108
  const standard = await walkInPicker(page, 4, 'Poudel', 'Hari Poudel');
  await pointAt(page, standard.getByText('108', { exact: true }), 900);
  await pointAt(page, standard.getByText('Dirty').first(), 2500);
  await clip.stop();

  await browser.close();
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
