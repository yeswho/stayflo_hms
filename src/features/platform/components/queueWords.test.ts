import type { QueueOverview } from '../model';
import { describe, expect, it } from 'vitest';
import { alertsFor, duration, inspectorHref, secondsSince, utc } from './queueWords';

const healthy: QueueOverview = {
  generatedAt: '2026-12-13T04:15:02.000Z',
  redis: { ok: true, endpoint: '127.0.0.1:6379/0', latencyMs: 0.3, version: '7.4.1', uptimeSeconds: 90, usedMemory: '1M', maxMemory: null, clients: 3, evictionPolicy: 'noeviction' },
  queues: [{ name: 'default', paused: false, workers: 1, counts: { waiting: 0, active: 0, delayed: 0, prioritized: 0, failed: 0, completed: 4 } }],
  schedulers: [],
  outbox: { pending: 0, due: 0, waiting: 0, failing: 0, oldestDueSeconds: null, nextAvailableAt: null, dispatchedLastHour: 9, p95LagSeconds: 0.4, lastRelayError: null },
  jobs: { running: 0, succeeded: 9, failed: 0, dead: 0, stuck: 0 },
  topics: [],
};

describe('queue dashboard words', () => {
  it('formats durations and UTC times', () => {
    expect([duration(4.4), duration(59), duration(60), duration(3_900), duration(7_200), duration(97_200)]).toEqual(['4 s', '59 s', '1 min', '1 h 5 min', '2 h', '1 d 3 h']);
    expect(utc('2026-12-13T04:15:02.123Z')).toBe('2026-12-13 04:15:02');
    expect(utc(null)).toBe('—');
    expect(secondsSince('2026-12-13T04:14:02.000Z', healthy.generatedAt)).toBe(60);
  });

  it('builds inspector links without empty or default values', () => {
    expect(inspectorHref({ tab: 'jobs' })).toBe('/admin/queues');
    expect(inspectorHref({ tab: 'outbox', state: 'failing', q: undefined })).toBe('/admin/queues?tab=outbox&state=failing');
    expect(inspectorHref({ tab: 'jobs', status: 'dead', topic: 'invoice.render_pdf' })).toBe('/admin/queues?status=dead&topic=invoice.render_pdf');
  });

  it('raises nothing when healthy', () => {
    expect(alertsFor(healthy)).toEqual([]);
  });

  it('raises every problem, most urgent first', () => {
    const alerts = alertsFor({
      ...healthy,
      redis: { ...healthy.redis, evictionPolicy: 'allkeys-lru' } as QueueOverview['redis'],
      queues: [
        { name: 'exports', paused: false, workers: 0, counts: { waiting: 2, active: 0, delayed: 0, prioritized: 0, failed: 0, completed: 0 } },
        { name: 'imports', paused: true, workers: 1, counts: { waiting: 0, active: 0, delayed: 0, prioritized: 0, failed: 0, completed: 0 } },
        // An idle queue without a worker is not a problem yet
        { name: 'payments', paused: false, workers: 0, counts: { waiting: 0, active: 0, delayed: 0, prioritized: 0, failed: 0, completed: 0 } },
      ],
      schedulers: [{ id: 'payments.poll', queue: 'payments', topic: 'payments.poll', pattern: '*/2 * * * *', tz: 'UTC', registered: false, nextRunAt: null, lastRun: null }],
      outbox: { ...healthy.outbox, due: 3, failing: 1, oldestDueSeconds: 95 },
      jobs: { ...healthy.jobs, dead: 2, stuck: 1 },
    });

    expect(alerts.map(alert => alert.id)).toEqual(['eviction', 'no_workers', 'relay_failing', 'dead', 'paused', 'unregistered', 'lag', 'stuck']);
    expect(alerts.find(alert => alert.id === 'no_workers')?.values).toEqual({ queues: 'exports' });
    expect(alerts.find(alert => alert.id === 'lag')?.values).toEqual({ wait: '1 min', count: 3 });
  });

  it('reports only that Redis is down when it is', () => {
    const alerts = alertsFor({ ...healthy, redis: { ok: false, endpoint: '127.0.0.1:6379/0', error: 'ECONNREFUSED' }, queues: [] });

    expect(alerts.map(alert => alert.id)).toEqual(['redis_down']);
  });
});
