import type { Inspector, InspectorFilters, JobRunView, OutboxView, QueueActions, QueueOverview } from '../model';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { QueueDashboard } from './QueueDashboard';
import '@/styles/global.css';

const push = vi.fn();
const refresh = vi.fn();
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => ({ push, refresh }),
  Link: ({ href, children, scroll: _scroll, ...rest }: { href: string; scroll?: boolean; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

const NOW = '2026-12-13T04:15:02.000Z';
const DEAD = '00000000-0000-4000-8000-000000000a05';

const overview: QueueOverview = {
  generatedAt: NOW,
  redis: { ok: true, endpoint: '127.0.0.1:6379/0', latencyMs: 0.4, version: '7.4.1', uptimeSeconds: 93_784, usedMemory: '2.31M', maxMemory: null, clients: 7, evictionPolicy: 'noeviction' },
  queues: [
    { name: 'default', paused: false, workers: 1, counts: { waiting: 0, active: 1, delayed: 0, prioritized: 0, failed: 0, completed: 1_284 } },
    { name: 'night-audit', paused: false, workers: 1, counts: { waiting: 0, active: 0, delayed: 0, prioritized: 0, failed: 0, completed: 1_440 } },
    { name: 'imports', paused: false, workers: 1, counts: { waiting: 0, active: 0, delayed: 0, prioritized: 0, failed: 0, completed: 6 } },
    { name: 'exports', paused: false, workers: 1, counts: { waiting: 2, active: 0, delayed: 1, prioritized: 0, failed: 3, completed: 41 } },
    { name: 'payments', paused: false, workers: 1, counts: { waiting: 0, active: 0, delayed: 0, prioritized: 0, failed: 0, completed: 720 } },
  ],
  schedulers: [
    { id: 'inventory.materialize:daily', queue: 'default', topic: 'inventory.materialize_all', pattern: '30 0 * * *', tz: 'UTC', registered: true, nextRunAt: '2026-12-14T00:30:00.000Z', lastRun: { key: 'repeat:a', status: 'succeeded', at: '2026-12-13T00:30:04.000Z', error: null } },
    { id: 'payments.poll', queue: 'payments', topic: 'payments.poll', pattern: '*/2 * * * *', tz: 'UTC', registered: true, nextRunAt: '2026-12-13T04:16:00.000Z', lastRun: { key: 'repeat:b', status: 'succeeded', at: '2026-12-13T04:14:01.000Z', error: null } },
    { id: 'night_audit.tick', queue: 'night-audit', topic: 'night_audit.tick', pattern: '* * * * *', tz: 'UTC', registered: true, nextRunAt: '2026-12-13T04:16:00.000Z', lastRun: { key: 'repeat:c', status: 'succeeded', at: '2026-12-13T04:15:00.000Z', error: null } },
    { id: 'restaurant.prune_guest_attempts:daily', queue: 'default', topic: 'restaurant.prune_guest_attempts', pattern: '0 21 * * *', tz: 'UTC', registered: false, nextRunAt: null, lastRun: null },
  ],
  outbox: { pending: 3, due: 0, waiting: 2, failing: 1, oldestDueSeconds: null, nextAvailableAt: '2026-12-13T04:25:00.000Z', dispatchedLastHour: 182, p95LagSeconds: 0.9, lastRelayError: 'connect ECONNREFUSED 127.0.0.1:6379' },
  jobs: { running: 1, succeeded: 4_812, failed: 1, dead: 2, stuck: 0 },
  topics: [
    { topic: 'invoice.render_pdf', queue: 'exports', attempts: 5, last24h: { succeeded: 38, failed: 1, dead: 2, running: 0 }, lastFinishedAt: '2026-12-13T04:02:10.000Z' },
    { topic: 'reservation.created', queue: 'default', attempts: 5, last24h: { succeeded: 61, failed: 0, dead: 0, running: 0 }, lastFinishedAt: '2026-12-13T04:11:43.000Z' },
  ],
};

const job = (extra: Partial<JobRunView> = {}): JobRunView => ({
  key: DEAD,
  topic: 'invoice.render_pdf',
  queue: 'exports',
  orgId: 'org_himalaya',
  orgName: 'Himalaya Hotels',
  status: 'dead',
  stuck: false,
  attempts: 5,
  maxAttempts: 5,
  payload: { propertyId: '00000000-0000-4000-8000-0000000000a1', invoiceId: '00000000-0000-4000-8000-0000000009a1' },
  result: null,
  lastError: 'Failed to launch the browser process: Chromium not found at /usr/bin/chromium',
  relayed: true,
  createdAt: '2026-12-13T03:40:00.000Z',
  updatedAt: '2026-12-13T03:52:31.000Z',
  finishedAt: null,
  ...extra,
});

const jobs: Inspector = {
  tab: 'jobs',
  next: null,
  rows: [
    job(),
    job({ key: '00000000-0000-4000-8000-000000000a06', status: 'failed', attempts: 2, updatedAt: '2026-12-13T04:14:20.000Z' }),
    job({ key: '00000000-0000-4000-8000-000000000a07', topic: 'reservation.created', queue: 'default', status: 'succeeded', attempts: 1, lastError: null, result: { consumers: 0 }, finishedAt: '2026-12-13T04:11:43.000Z', updatedAt: '2026-12-13T04:11:43.000Z' }),
    job({ key: 'repeat:night_audit.tick:1765599300000', topic: 'night_audit.tick', queue: 'night-audit', orgId: null, orgName: null, status: 'succeeded', attempts: 1, maxAttempts: 3, payload: {}, result: { queued: 0 }, lastError: null, relayed: false, updatedAt: '2026-12-13T04:15:00.000Z' }),
  ],
};

const outboxRow = (extra: Partial<OutboxView> = {}): OutboxView => ({
  id: '00000000-0000-4000-8000-000000000b01',
  topic: 'report.export',
  queue: 'exports',
  orgId: 'org_himalaya',
  orgName: 'Himalaya Hotels',
  state: 'waiting',
  payload: { propertyId: '00000000-0000-4000-8000-0000000000a1', exportId: '00000000-0000-4000-8000-0000000009b1' },
  dedupeKey: null,
  attempts: 0,
  lastError: null,
  availableAt: '2026-12-13T04:25:00.000Z',
  createdAt: '2026-12-13T04:15:00.000Z',
  ...extra,
});

function renderDashboard(props: { overview?: QueueOverview; inspector?: Inspector; filters?: InspectorFilters; canManage?: boolean } = {}) {
  const actions = {
    retry: vi.fn(async ({ input }: { input: { keys: string[] } }) => ({ ok: true as const, data: input.keys.map(key => ({ key, outcome: 'relay' as const })) })),
    runScheduler: vi.fn(async () => ({ ok: true as const, data: { queued: true, topic: 'payments.poll' } })),
    dispatch: vi.fn(async () => ({ ok: true as const, data: { released: 1 } })),
  } satisfies QueueActions;
  const screen = render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <QueueDashboard
        overview={props.overview ?? overview}
        inspector={props.inspector ?? jobs}
        filters={props.filters ?? { tab: 'jobs' }}
        orgs={[{ id: 'org_himalaya', name: 'Himalaya Hotels' }]}
        canManage={props.canManage ?? true}
        actions={actions}
      />
    </NextIntlClientProvider>,
  );
  return { screen, actions };
}

afterEach(() => {
  push.mockClear();
  refresh.mockClear();
});

describe('QueueDashboard', () => {
  it('leads with what needs attention, then health, queues and schedulers', async () => {
    renderDashboard();

    await expect.element(page.getByText('1 outbox row couldn\'t be handed to Redis.')).toBeVisible();
    await expect.element(page.getByText('2 dead jobs.')).toBeVisible();
    await expect.element(page.getByText('Not registered in Redis: restaurant.prune_guest_attempts:daily.')).toBeVisible();
    await expect.element(page.getByRole('group', { name: 'Queue health' }).or(page.getByLabelText('Queue health'))).toBeVisible();
    await expect.element(page.getByRole('row', { name: /exports/ }).first()).toBeVisible();
    await expect.element(page.getByText('Missing')).toBeVisible();
    await expect.element(page.getByText('Updated 2026-12-13 04:15:02 UTC')).toBeVisible();
  });

  it('says all clear when nothing is wrong', async () => {
    renderDashboard({ overview: { ...overview, outbox: { ...overview.outbox, failing: 0 }, jobs: { ...overview.jobs, dead: 0 }, schedulers: overview.schedulers.slice(0, 3) } });

    await expect.element(page.getByText(/^All clear/)).toBeVisible();
  });

  it('shows Redis down without inventing queue numbers', async () => {
    renderDashboard({ overview: { ...overview, redis: { ok: false, endpoint: '127.0.0.1:6379/0', error: 'connect ECONNREFUSED 127.0.0.1:6379' }, queues: [], schedulers: overview.schedulers.map(s => ({ ...s, registered: null, nextRunAt: null })) } });

    await expect.element(page.getByText('Redis is unreachable.')).toBeVisible();
    await expect.element(page.getByText('Can\'t read the queues: Redis at 127.0.0.1:6379/0 doesn\'t answer.')).toBeVisible();
    expect(page.getByText('Missing').elements()).toHaveLength(0);
  });

  it('refreshes live every few seconds until paused', async () => {
    vi.useFakeTimers();
    try {
      renderDashboard();
      await vi.advanceTimersByTimeAsync(5_100);

      expect(refresh).toHaveBeenCalledTimes(1);

      await page.getByRole('button', { name: 'Live' }).click();

      await expect.element(page.getByRole('button', { name: 'Paused' })).toHaveAttribute('aria-pressed', 'false');

      await vi.advanceTimersByTimeAsync(15_000);

      expect(refresh).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('opens a job with its payload and error, and retries it', async () => {
    const { actions } = renderDashboard();

    await page.getByRole('button', { name: `Open ${DEAD}` }).click();
    const sheet = page.getByRole('dialog');

    await expect.element(sheet.getByText('Chromium not found', { exact: false }).first()).toBeVisible();
    await expect.element(sheet.getByText('"invoiceId": "00000000-0000-4000-8000-0000000009a1"', { exact: false })).toBeVisible();

    await sheet.getByRole('button', { name: 'Retry' }).click();

    expect(actions.retry).toHaveBeenCalledWith({ input: { keys: [DEAD] } });
    await expect.element(page.getByText('1 job re-sent through the outbox')).toBeVisible();
    expect(refresh).toHaveBeenCalled();
  });

  it('retries a selection of failed and dead jobs only', async () => {
    const { actions } = renderDashboard();

    await page.getByRole('checkbox', { name: 'Select every row that can be changed' }).click();
    await page.getByRole('button', { name: 'Retry 2 jobs' }).click();

    expect(actions.retry).toHaveBeenCalledWith({ input: { keys: [DEAD, '00000000-0000-4000-8000-000000000a06'] } });
  });

  it('runs a scheduler now', async () => {
    const { actions } = renderDashboard();
    await page.getByRole('button', { name: 'Run payments.poll now' }).click();

    expect(actions.runScheduler).toHaveBeenCalledWith({ input: { id: 'payments.poll' } });
    await expect.element(page.getByText('payments.poll is queued. The relay sends it within a few seconds.')).toBeVisible();
  });

  it('filters through the URL', async () => {
    renderDashboard();
    await page.getByRole('combobox', { name: 'Status' }).selectOptions('dead');
    await page.getByRole('textbox', { name: 'Search' }).fill('chromium');
    await page.getByRole('button', { name: 'Apply' }).click();

    expect(push).toHaveBeenCalledWith('/admin/queues?status=dead&q=chromium', { scroll: false });
  });

  it('dispatches waiting outbox rows now', async () => {
    const { actions } = renderDashboard({
      inspector: { tab: 'outbox', next: null, rows: [outboxRow(), outboxRow({ id: '00000000-0000-4000-8000-000000000b02', state: 'due', availableAt: '2026-12-13T04:14:58.000Z' })] },
      filters: { tab: 'outbox' },
    });

    await expect.element(page.getByText('in 9 min')).toBeVisible();

    await userEvent.click(page.getByRole('checkbox', { name: 'Select every row that can be changed' }));
    await page.getByRole('button', { name: 'Dispatch 1 row now' }).click();

    expect(actions.dispatch).toHaveBeenCalledWith({ input: { ids: ['00000000-0000-4000-8000-000000000b01'] } });
  });

  it('is read-only for support', async () => {
    renderDashboard({ canManage: false });

    expect(page.getByRole('button', { name: /^Run .* now$/ }).elements()).toHaveLength(0);
    expect(page.getByRole('checkbox').elements()).toHaveLength(0);

    await page.getByRole('button', { name: `Open ${DEAD}` }).click();

    await expect.element(page.getByRole('dialog').getByText('Payload')).toBeVisible();
    expect(page.getByRole('dialog').getByRole('button', { name: 'Retry' }).elements()).toHaveLength(0);
  });
});
