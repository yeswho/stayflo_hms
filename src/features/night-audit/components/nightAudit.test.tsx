import type { AuditRunView, NightAuditView } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { NightAuditPrechecks } from './NightAuditPrechecks';
import { NightAuditRun } from './NightAuditRun';
import '@/styles/global.css';

const refresh = vi.fn();
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => ({ refresh }),
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000099' };
const R1 = '00000000-0000-4000-8000-0000000000a1';
const R2 = '00000000-0000-4000-8000-0000000000a2';
const H1 = '00000000-0000-4000-8000-0000000000b1';
const data = (extra: Partial<NightAuditView> = {}): NightAuditView => ({
  businessDate: '2026-12-07',
  calendarDate: '2026-12-07',
  dayStatus: 'open',
  outstanding: 4,
  run: null,
  checks: {
    arrival: [
      { id: R1, confirmationNo: 'PKR-1001', guest: 'Asha Gurung', arrival: '2026-12-06', roomType: 'DLX', guarantee: 'none', acknowledged: null },
      { id: R2, confirmationNo: 'PKR-1002', guest: 'Ram Thapa', arrival: '2026-12-07', roomType: 'STD', guarantee: 'none', acknowledged: null },
    ],
    departure: [],
    house_folio: [{ id: H1, payee: 'Staff meals', balanceMinor: '80000', acknowledged: { by: 'Sita Rai', at: '2026-12-07T15:55:00Z', note: null } }],
    payment_intent: [{ id: 'i1', provider: 'khalti', amountMinor: '150000', createdAt: '2026-12-07T10:00:00Z', folioId: 'f1', reservationId: R1, confirmationNo: 'PKR-1001', payee: 'Asha Gurung', acknowledged: null }],
    kitchen_order: [{ id: 'k1', kotNo: 12, businessDate: '2026-12-07', room: '204', guest: 'Asha Gurung', status: 'ready', reservationId: R1, acknowledged: null }],
    expense_waiting: [{ id: 'e1', description: null, payee: 'Ram Plumbing', category: 'Repairs and maintenance', totalMinor: '1250000', businessDate: '2026-12-07', acknowledged: null }],
    cash_count: [{ id: 'p1', businessDate: '2026-12-07', acknowledged: null }],
  },
  ...extra,
});
const clear = { arrival: [], departure: [], house_folio: [], payment_intent: [], kitchen_order: [], expense_waiting: [], cash_count: [] };
const RUN = '00000000-0000-4000-8000-0000000000c1';
const run = (extra: Partial<AuditRunView> = {}): AuditRunView => ({
  id: RUN,
  businessDate: '2026-12-07',
  status: 'failed',
  trigger: 'manual',
  startedBy: 'Sita Rai',
  startedAt: '2026-12-07T17:15:00Z',
  finishedAt: null,
  error: 'worker lost the database',
  autoAcknowledged: 0,
  steps: [
    { step: 'no_shows', status: 'succeeded', attempts: 1, output: { noShows: 1, feesMinor: '904000' }, error: null },
    { step: 'room_charges', status: 'failed', attempts: 2, output: null, error: 'worker lost the database' },
    { step: 'journal', status: 'pending', attempts: 0, output: null, error: null },
    { step: 'statistics', status: 'pending', attempts: 0, output: null, error: null },
    { step: 'close_day', status: 'pending', attempts: 0, output: null, error: null },
    { step: 'exports', status: 'pending', attempts: 0, output: null, error: null },
  ],
  report: null,
  money: null,
  ...extra,
});
const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;

describe('NightAuditPrechecks (Units 4.9, 5.7, 15.3)', () => {
  it('lists each check with links to resolve, and who acknowledged what', async () => {
    await render(wrap(<NightAuditPrechecks data={data()} currency="NPR" calendar="nepal" timezone="Asia/Kathmandu" property={property} acknowledge={vi.fn()} start={null} retry={null} report={null} />));

    await expect.element(page.getByRole('status')).toHaveTextContent('4 items need resolving or acknowledging before the audit.');
    await expect.element(page.getByRole('heading', { name: /^Arrivals not checked in\s*2$/ })).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'PKR-1001' }).first()).toHaveAttribute('href', `/dashboard/pokhara/reservations/${R1}`);
    await expect.element(page.getByText('Due 6 Dec 2026')).toBeVisible();
    await expect.element(page.getByText('Every guest due out today has left.')).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Staff meals' })).toHaveAttribute('href', `/dashboard/pokhara/house-accounts/${H1}`);
    // 15:55 UTC is 21:40 in Kathmandu (+05:45)
    await expect.element(page.getByText('Acknowledged by Sita Rai at 21:40')).toBeVisible();
    await expect.element(page.getByText('Khalti request from 15:45')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Acknowledge Staff meals' })).not.toBeInTheDocument();
    // Room-service orders not delivered yet (Unit 5.7): to the kitchen screen
    await expect.element(page.getByRole('heading', { name: /^Room-service orders not delivered\s*1$/ })).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'KOT 12' })).toHaveAttribute('href', '/dashboard/pokhara/kitchen');
    await expect.element(page.getByText('Ready, not delivered')).toBeVisible();
    // Money out (Unit 15.3): expenses waiting for a manager, and the drawer not counted
    await expect.element(page.getByRole('heading', { name: /^Expenses waiting for approval\s*1$/ })).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Ram Plumbing' })).toHaveAttribute('href', '/dashboard/pokhara/expenses');
    await expect.element(page.getByRole('heading', { name: /^Cash drawer not counted\s*1$/ })).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Today’s cash count' })).toHaveAttribute('href', '/dashboard/pokhara/cash');
  });

  it('acknowledges one item or all of a check', async () => {
    const acknowledge = vi.fn()
      .mockResolvedValueOnce({ ok: true, data: { acknowledged: 2 } })
      .mockResolvedValueOnce({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { itemIds: ['stale'] } } });
    await render(wrap(<NightAuditPrechecks data={data()} currency="NPR" calendar="nepal" timezone="Asia/Kathmandu" property={property} acknowledge={acknowledge} start={null} retry={null} report={null} />));

    await page.getByRole('button', { name: 'Acknowledge all 2' }).click();

    expect(acknowledge).toHaveBeenCalledWith(expect.objectContaining({ ...property, input: { check: 'arrival', itemIds: [R1, R2], note: null } }));
    await expect.element(page.getByText('Acknowledged 2 items.')).toBeVisible();
    expect(refresh).toHaveBeenCalled();

    await page.getByRole('button', { name: 'Acknowledge PKR-1001' }).last().click();

    expect(acknowledge).toHaveBeenLastCalledWith(expect.objectContaining({ input: { check: 'payment_intent', itemIds: ['i1'], note: null } }));
    await expect.element(page.getByRole('alert')).toHaveTextContent('Some of these were resolved meanwhile.');
  });

  it('is read-only once the audit has started, or without the permission', async () => {
    await render(wrap(<NightAuditPrechecks data={data({ dayStatus: 'auditing' })} currency="NPR" calendar="gregorian" timezone="Asia/Kathmandu" property={property} acknowledge={vi.fn()} start={null} retry={null} report={null} />));

    await expect.element(page.getByText('Audit in progress')).toBeVisible();
    await expect.element(page.getByRole('button', { name: /Acknowledge/ })).not.toBeInTheDocument();
  });

  it('says when everything is clear', async () => {
    await render(wrap(<NightAuditPrechecks data={data({ outstanding: 0, checks: { arrival: [], departure: [], house_folio: [], payment_intent: [], kitchen_order: [], expense_waiting: [], cash_count: [] } })} currency="NPR" calendar="nepal" timezone="Asia/Kathmandu" property={property} acknowledge={null} start={null} retry={null} report={null} />));

    await expect.element(page.getByRole('status')).toHaveTextContent('All pre-checks are resolved or acknowledged.');
    await expect.element(page.getByText('No gateway payment is waiting.')).toBeVisible();
  });

  it('starts the audit once every pre-check is clear', async () => {
    const start = vi.fn().mockResolvedValue({ ok: true, data: { runId: RUN } });
    await render(wrap(<NightAuditPrechecks data={data({ outstanding: 0, checks: clear })} currency="NPR" calendar="nepal" timezone="Asia/Kathmandu" property={property} acknowledge={vi.fn()} start={start} retry={null} report={null} />));

    await page.getByRole('button', { name: 'Start night audit' }).click();

    // Closing the day can't be undone: a second, deliberate step
    expect(start).not.toHaveBeenCalled();
    await expect.element(page.getByText('This posts tonight\'s room charges, marks acknowledged arrivals as no-shows and closes 7 Dec 2026. It can\'t be undone.')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Start the audit' })).toHaveFocus();

    await page.getByRole('button', { name: 'Cancel' }).click();
    await page.getByRole('button', { name: 'Start night audit' }).click();
    await page.getByRole('button', { name: 'Start the audit' }).click();

    expect(start).toHaveBeenCalledWith(expect.objectContaining({ ...property, input: {} }));
    expect(refresh).toHaveBeenCalled();
  });

  it('won\'t close a business date that hasn\'t begun, and says how to carry on', async () => {
    const start = vi.fn();
    await render(wrap(<NightAuditPrechecks data={data({ businessDate: '2026-12-15', calendarDate: '2026-12-13', outstanding: 0, checks: clear })} currency="NPR" calendar="nepal" timezone="Asia/Kathmandu" property={property} acknowledge={vi.fn()} start={start} retry={null} report={null} />));

    await expect.element(page.getByText('15 Dec 2026 hasn\'t started yet here: today is 13 Dec 2026.')).toBeVisible();
    await expect.element(page.getByText(/a day was closed early/)).toBeVisible();
    expect(page.getByRole('button', { name: 'Start night audit' }).elements()).toHaveLength(0);
  });

  it('counts the days to catch up when the business date is behind', async () => {
    await render(wrap(<NightAuditPrechecks data={data({ calendarDate: '2026-12-12', outstanding: 0, checks: clear })} currency="NPR" calendar="nepal" timezone="Asia/Kathmandu" property={property} acknowledge={vi.fn()} start={vi.fn()} retry={null} report={null} />));

    await expect.element(page.getByText('The business date is 5 days behind the calendar. Run the audit once for each day to catch up.')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Start night audit' })).toBeEnabled();
  });

  it('explains a refusal for a date that hasn\'t begun', async () => {
    const start = vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { businessDate: ['future', '2026-12-06'] } } });
    await render(wrap(<NightAuditPrechecks data={data({ outstanding: 0, checks: clear })} currency="NPR" calendar="nepal" timezone="Asia/Kathmandu" property={property} acknowledge={vi.fn()} start={start} retry={null} report={null} />));

    await page.getByRole('button', { name: 'Start night audit' }).click();
    await page.getByRole('button', { name: 'Start the audit' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('This business date hasn\'t started yet at the property (today is 6 Dec 2026), so it can\'t be closed.');
  });

  it('keeps start disabled while items are open', async () => {
    await render(wrap(<NightAuditPrechecks data={data()} currency="NPR" calendar="nepal" timezone="Asia/Kathmandu" property={property} acknowledge={vi.fn()} start={vi.fn()} retry={null} report={null} />));

    await expect.element(page.getByRole('button', { name: 'Start night audit' })).toBeDisabled();
  });

  it('shows a failed run step by step, and retries from the failed step', async () => {
    const retry = vi.fn().mockResolvedValue({ ok: true, data: { runId: RUN, step: 'room_charges' } });
    await render(wrap(<NightAuditPrechecks data={data({ dayStatus: 'auditing', outstanding: 0, checks: clear, run: run() })} currency="NPR" calendar="nepal" timezone="Asia/Kathmandu" property={property} acknowledge={vi.fn()} start={vi.fn()} retry={retry} report={null} />));

    await expect.element(page.getByRole('heading', { name: 'Audit of 7 Dec 2026' })).toBeVisible();
    await expect.element(page.getByText('Started by Sita Rai at 23:00')).toBeVisible();
    await expect.element(page.getByText('Stopped at Room charges. Fix the cause, then retry from that step. Postings stay paused.')).toBeVisible();
    await expect.element(page.getByText('1 no-show, NPR 9,040.00 in fees')).toBeVisible();
    await expect.element(page.getByText('Stopped with an error.')).toBeVisible();
    await expect.element(page.getByText('worker lost the database')).not.toBeVisible();

    await page.getByText('Technical detail').click();

    await expect.element(page.getByText('worker lost the database')).toBeVisible();
    await expect.element(page.getByText('· 2 tries')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Start night audit' })).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Retry' }).click();

    expect(retry).toHaveBeenCalledWith(expect.objectContaining({ ...property, input: { runId: RUN } }));
  });

  it('refreshes while the run goes, and says what each finished step did', async () => {
    refresh.mockClear();
    const steps = run().steps.map((st, i) => i < 5
      ? { ...st, status: 'succeeded' as const, attempts: 1, error: null, output: [{ noShows: 0 }, { posted: 2, totalMinor: '994400' }, { entryId: 'e', postings: 8 }, { occupancyBps: 6667, adrMinor: '400000', revparMinor: '266667' }, { businessDate: '2026-12-08', hkTasks: 2 }][i]! }
      : { ...st, status: 'running' as const });
    await render(wrap(<NightAuditRun run={run({ status: 'running', error: null, steps })} currency="NPR" timezone="Asia/Kathmandu" property={property} retry={vi.fn()} pollMs={50} />));

    await expect.element(page.getByRole('status')).toHaveTextContent('Step 6 of 6. Postings are paused until the day closes.');
    await expect.element(page.getByText('No one left to arrive')).toBeVisible();
    await expect.element(page.getByText('2 nights charged, NPR 9,944.00 with taxes')).toBeVisible();
    await expect.element(page.getByText('8 postings in one journal entry')).toBeVisible();
    await expect.element(page.getByText('Occupancy 66.67% · ADR NPR 4,000.00 · RevPAR NPR 2,666.67')).toBeVisible();
    await expect.element(page.getByText('Business date now 8 Dec 2026; 2 housekeeping tasks')).toBeVisible();
    await expect.element(page.getByText(/acknowledged automatically/)).not.toBeInTheDocument();
    await expect.poll(() => refresh.mock.calls.length).toBeGreaterThan(1);
  });

  it('notes the last audit once the next day is open', async () => {
    await render(wrap(<NightAuditPrechecks data={data({ businessDate: '2026-12-08', run: run({ status: 'succeeded', error: null, finishedAt: '2026-12-07T17:40:00Z' }) })} currency="NPR" calendar="nepal" timezone="Asia/Kathmandu" property={property} acknowledge={vi.fn()} start={vi.fn()} retry={null} report={null} />));

    await expect.element(page.getByText('The audit of 7 Dec 2026 finished at 23:25.')).toBeVisible();
    await expect.element(page.getByRole('heading', { name: /^Audit of/ })).not.toBeInTheDocument();
  });

  it('shows the closed day\'s money in and out beside its report: payments, money out, the estimated profit, the cash count', async () => {
    const money = { paymentsNetMinor: '4500000', expensesMinor: '120000', vendorPaidMinor: '500000', billsMinor: '1130000', profitMinor: '-250000', cashDifferenceMinor: '-30000', cashCounted: true };
    const finished = run({ status: 'succeeded', error: null, finishedAt: '2026-12-07T17:40:00Z', report: { id: 'x1', status: 'succeeded' }, money });
    await render(wrap(<NightAuditPrechecks data={data({ businessDate: '2026-12-08', run: finished })} currency="NPR" calendar="nepal" timezone="Asia/Kathmandu" property={property} acknowledge={vi.fn()} start={vi.fn()} retry={null} report={{ download: vi.fn(), remake: vi.fn() }} />));

    const figures = page.getByRole('list', { name: 'The day’s money' }).or(page.getByLabelText('The day’s money'));

    await expect.element(figures.getByText('NPR 45,000.00')).toBeVisible();
    // Money out: expenses and vendor payments
    await expect.element(figures.getByText('NPR 6,200.00')).toBeVisible();
    await expect.element(figures.getByText('Expenses and vendor payments; bills recorded NPR 11,300.00')).toBeVisible();
    await expect.element(figures.getByText('NPR 2,500.00')).toHaveClass(/text-destructive/);
    await expect.element(figures.getByText('Short NPR 300.00')).toHaveClass(/text-destructive/);
  });

  it('offers the closed day\'s night audit report to download, waits while it is made, and makes it again', async () => {
    const EXPORT = '00000000-0000-4000-8000-0000000000e1';
    // A refused link, so the test browser stays on the page; the error says so
    const download = vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x' } });
    const remake = vi.fn().mockResolvedValue({ ok: true, data: { exportId: EXPORT } });
    const view = (report: AuditRunView['report']) => (
      <NightAuditPrechecks
        data={data({ businessDate: '2026-12-08', checks: clear, outstanding: 0, run: run({ status: 'succeeded', error: null, finishedAt: '2026-12-07T17:40:00Z', report }) })}
        currency="NPR"
        calendar="nepal"
        timezone="Asia/Kathmandu"
        property={property}
        acknowledge={vi.fn()}
        start={vi.fn()}
        retry={null}
        report={{ download, remake }}
      />
    );
    const screen = await render(wrap(view({ id: EXPORT, status: 'succeeded' })));

    await expect.element(page.getByRole('heading', { name: 'Night audit report · 7 Dec 2026' })).toBeVisible();

    await page.getByRole('button', { name: 'Download report' }).click();

    expect(download).toHaveBeenCalledWith(expect.objectContaining({ ...property, input: { exportId: EXPORT } }));
    await expect.element(page.getByRole('alert')).toHaveTextContent('Couldn\'t get the report. Try again.');

    await screen.rerender(wrap(view({ id: EXPORT, status: 'pending' })));

    await expect.element(page.getByText('Preparing the file…')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Download report' })).not.toBeInTheDocument();

    // Never made (storage was off at the audit): make it now, for that day, in the page's language
    await screen.rerender(wrap(view(null)));
    await page.getByRole('button', { name: 'Make the report' }).click();

    expect(remake).toHaveBeenCalledWith(expect.objectContaining({ input: { date: '2026-12-07', locale: 'en' } }));
  });

  it('shows no report to staff who can\'t read reports', async () => {
    await render(wrap(<NightAuditPrechecks data={data({ businessDate: '2026-12-08', run: run({ status: 'succeeded', error: null, finishedAt: '2026-12-07T17:40:00Z', report: { id: 'x', status: 'succeeded' } }) })} currency="NPR" calendar="nepal" timezone="Asia/Kathmandu" property={property} acknowledge={vi.fn()} start={vi.fn()} retry={null} report={null} />));

    await expect.element(page.getByText('The audit of 7 Dec 2026 finished at 23:25.')).toBeVisible();
    await expect.element(page.getByRole('heading', { name: /Night audit report/ })).not.toBeInTheDocument();
  });

  it('flags what a scheduled run acknowledged itself', async () => {
    const scheduled = run({ status: 'running', error: null, trigger: 'scheduled', startedBy: null, autoAcknowledged: 2 });
    const acked = data({ dayStatus: 'auditing', run: scheduled });
    acked.checks.arrival[0]!.acknowledged = { by: 'system', at: '2026-12-07T20:15:00Z', note: 'Auto-acknowledged by the scheduled audit' };
    await render(wrap(<NightAuditPrechecks data={acked} currency="NPR" calendar="nepal" timezone="Asia/Kathmandu" property={property} acknowledge={vi.fn()} start={null} retry={null} report={null} />));

    await expect.element(page.getByText('Started on schedule at 23:00')).toBeVisible();
    await expect.element(page.getByText('2 pre-check items were acknowledged automatically by the schedule.')).toBeVisible();
    await expect.element(page.getByText('Acknowledged by the scheduled audit at 02:00')).toBeVisible();
  });
});
