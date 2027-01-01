// Episode 3, "रातको २ बजेको रिपोर्ट" (docs/sales/video-series.md §7): the StayFlo half, in the
// English interface and dark mode (the episode's captions and story are Nepali; the app on screen is English).
// Run it the day of the seed, or the day after (the seed leaves yesterday open, as at a real 2 a.m. audit), and
// once only, because the audit closes the day for good: a retake needs a fresh seed under a new DEMO_SLUG.
// Clips land in docs/sales/video/clips/:
//
//   ep3-01-loose-ends     the night audit page listing the day's three loose ends
//   ep3-02-check-out      Bikash takes Rohan Mehta's payment and checks him out of 308
//   ep3-03-acknowledge    back on night audit: the no-show and the café bill acknowledged
//   ep3-04-run            the audit started and every step ticking off
//   ep3-05-reports        the owner's view: occupancy for the four nights, then the day's payments
//   ep3-06-phone          the same occupancy report on a phone
//
//   npx tsx scripts/demo/record/episode3.ts

import type { Locator } from '@playwright/test';
import { expect } from '@playwright/test';
import { click, open, pointAt, record, scroll, settle, url } from './recorder';

// The app's English labels (src/locales/en.json)
const T = {
  takePayment: 'Take payment',
  cash: 'Cash',
  recordPayment: 'Record payment',
  checkOut: 'Check out',
  acknowledge: 'Acknowledge',
  start: 'Start night audit',
  startConfirm: 'Start the audit',
};

// The seed leaves yesterday (Kathmandu) open for this audit; the owner's reports cover the four seeded days
const shift = (date: string, days: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
const AUDIT_DAY = process.env.EP3_DAY || shift(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(new Date()), -1);
const FIRST_DAY = shift(AUDIT_DAY, -3);

// Start from a later scene after a failure: EP3_FROM=3 (scenes before it have already changed the data)
const FROM = Number(process.env.EP3_FROM ?? 1);

/**
 * Waits for the page to show an action's result. About one action in ten is saved but the page misses the
 * refresh after it (seen in the production build, with or without recording); a reload would spoil the shot,
 * so the take stops and take-episode.sh starts a fresh one.
 */
async function landed(what: string, target: Locator, state: 'visible' | 'detached') {
  await target.waitFor({ state, timeout: 10_000 }).catch(() => {
    throw new Error(`STALLED: the page missed its refresh after ${what}; reseed and retake`);
  });
}

async function main() {
  const { browser, page } = await open({ user: 'bikash' });
  await page.goto(url('en', '/night-audit'));
  await settle(page, 1200);
  await page.mouse.move(900, 300);
  let clip;

  if (FROM <= 2) {
  // 1. The day's loose ends
    clip = await record(page, 'ep3-01-loose-ends');
    await page.waitForTimeout(1500);
    for (const text of ['HIM-100040', 'HIM-100035', 'Walk-in café']) {
      await pointAt(page, page.getByText(text, { exact: true }), 1400);
    }
    await page.waitForTimeout(800);
    await clip.stop();

    // 2. Rohan Mehta pays and checks out
    clip = await record(page, 'ep3-02-check-out');
    await click(page, page.getByText('HIM-100035', { exact: true }), 300);
    await settle(page, 1200);
    await scroll(page, 760, 1400);
    await page.waitForTimeout(900);
    await click(page, page.getByRole('button', { name: T.takePayment }));
    const payment = page.getByRole('dialog');
    await click(page, payment.getByText(T.cash, { exact: true }), 500);
    await pointAt(page, payment.locator('#p-amount'), 1000);
    await click(page, payment.getByRole('button', { name: T.recordPayment }), 300);
    await landed('the payment', payment, 'detached');
    await page.waitForTimeout(900);
    await scroll(page, -760, 1200);
    await click(page, page.getByRole('button', { name: T.checkOut }).first(), 1000);
    await click(page, page.getByRole('dialog').getByRole('button', { name: T.checkOut }), 300);
    await landed('the check-out', page.getByRole('dialog'), 'detached');
    await page.waitForTimeout(2200);
    await clip.stop();
  }

  if (FROM <= 4) {
    await page.goto(url('en', '/night-audit'));
    await settle(page, 1200);
  }
  const start = page.getByRole('button', { name: T.start });

  if (FROM <= 3) {
    // 3. Back on night audit: the no-show and the café acknowledged
    clip = await record(page, 'ep3-03-acknowledge');
    await page.waitForTimeout(800);
    for (const item of ['HIM-100040', 'Walk-in café']) {
      const button = page.getByRole('button', { name: `${T.acknowledge} ${item}`, exact: true });
      await click(page, button, 300);
      // The row says who acknowledged it once the page has it
      await landed(`acknowledging ${item}`, button, 'detached');
      await page.waitForTimeout(1000);
    }

    await expect(start).toBeEnabled();

    await pointAt(page, start, 1200);
    await clip.stop();
  }

  if (FROM <= 4) {
    // 4. Run it
    await expect(start).toBeEnabled();

    clip = await record(page, 'ep3-04-run');
    // Closing the day moves the hotel to the next one and the page swaps to it at once: note when the run's
    // panel goes, to end the clip on the steps ticking off
    await page.evaluate(() => {
      const w = window as unknown as { runSeen?: boolean; runGone?: number };
      new MutationObserver(() => {
        const shown = document.getElementById('audit-run') !== null;
        w.runSeen ||= shown;
        if (w.runSeen && !shown && w.runGone === undefined) {
          w.runGone = Date.now();
        }
      }).observe(document.body, { childList: true, subtree: true });
    });
    await click(page, start, 900);
    await click(page, page.getByRole('button', { name: T.startConfirm, exact: true }), 600);
    // The worker runs the six steps and the page follows them; it is done when it reports this day's audit finished
    const heading = page.getByRole('heading', { name: /^Audit of / }).first();
    await landed('starting the audit', heading, 'visible');
    const title = ((await heading.textContent()) ?? '').replace(/^Audit of /, '');
    await page.waitForFunction(
      // innerText, not textContent: the check reads the page line by line
      // Every step ticked (the shot to end on), or, if the page has already moved on, the day reported closed
      // eslint-disable-next-line unicorn/prefer-dom-node-text-content
      day => document.body.innerText.split('\n').filter(line => line.trim() === 'Done').length >= 6
        // eslint-disable-next-line unicorn/prefer-dom-node-text-content
        || document.body.innerText.split('\n').some(line => line.startsWith(`The audit of ${day} finished at`)),
      title,
      { timeout: 40_000 },
    );
    await page.waitForTimeout(500);
    const runGone = await page.evaluate(() => (window as unknown as { runGone?: number }).runGone);
    await clip.stop({ cutAt: runGone, hold: 2.5 });
  }
  await browser.close();

  // 5. The owner's reports
  const owner = await open({ user: 'thapa' });
  await owner.page.goto(url('en', `/reports?report=occupancy&from=${FIRST_DAY}&to=${AUDIT_DAY}`));
  await settle(owner.page, 1500);
  await owner.page.mouse.move(1000, 250);
  clip = await record(owner.page, 'ep3-05-reports');
  await owner.page.waitForTimeout(1500);
  await scroll(owner.page, 300, 1500);
  await owner.page.waitForTimeout(2500);
  await owner.page.goto(url('en', `/reports?report=payments&from=${AUDIT_DAY}&to=${AUDIT_DAY}`));
  await settle(owner.page, 1200);
  await owner.page.waitForTimeout(1500);
  await scroll(owner.page, 300, 1500);
  await owner.page.waitForTimeout(2500);
  await clip.stop();
  await owner.browser.close();

  // 6. On a phone
  const phone = await open({ user: 'thapa', width: 390, height: 844, scale: 3, mobile: true });
  await phone.page.goto(url('en', `/reports?report=occupancy&from=${FIRST_DAY}&to=${AUDIT_DAY}`));
  await settle(phone.page, 1500);
  clip = await record(phone.page, 'ep3-06-phone');
  await phone.page.waitForTimeout(1500);
  await scroll(phone.page, 500, 2000);
  await phone.page.waitForTimeout(2500);
  await clip.stop();
  await phone.browser.close();
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
