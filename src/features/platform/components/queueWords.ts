import type { InspectorFilters, QueueOverview } from '../model';
import { LAG_WARN_SECONDS } from '../model';

// Formatting and alert rules for the queue dashboard. Times are shown in UTC (the schedulers' zone and the one
// zone every org shares) and measured against the server's clock, so server and client render the same text.

/** `2026-12-13 04:15:02` (UTC). */
export function utc(at: string | null): string {
  return at ? `${at.slice(0, 10)} ${at.slice(11, 19)}` : '—';
}

/** Whole seconds → `45 s`, `3 min`, `2 h 5 min`, `4 d 2 h`. */
export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) {
    return `${s} s`;
  }
  const m = Math.floor(s / 60);
  if (m < 60) {
    return `${m} min`;
  }
  const h = Math.floor(m / 60);
  if (h < 24) {
    return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  }
  const d = Math.floor(h / 24);
  return h % 24 ? `${d} d ${h % 24} h` : `${d} d`;
}

/** Seconds from `at` to the server's `now` (positive: in the past). */
export function secondsSince(at: string, now: string): number {
  return (new Date(now).getTime() - new Date(at).getTime()) / 1000;
}

type AlertId = 'redis_down' | 'eviction' | 'no_workers' | 'paused' | 'unregistered' | 'relay_failing' | 'lag' | 'dead' | 'stuck';
export type Alert = { id: AlertId; tone: 'danger' | 'warn'; values?: Record<string, string | number> };

/** What needs a human, most urgent first. Each id is a message key (`alert_<id>`). */
export function alertsFor(overview: QueueOverview): Alert[] {
  const alerts: Alert[] = [];
  const { redis, queues, outbox, jobs, schedulers } = overview;
  if (!redis.ok) {
    alerts.push({ id: 'redis_down', tone: 'danger' });
  } else {
    if (redis.evictionPolicy && redis.evictionPolicy !== 'noeviction') {
      alerts.push({ id: 'eviction', tone: 'danger', values: { policy: redis.evictionPolicy } });
    }
    const idle = queues.filter(queue => queue.workers === 0 && queue.counts.waiting + queue.counts.prioritized + queue.counts.delayed > 0);
    if (idle.length > 0) {
      alerts.push({ id: 'no_workers', tone: 'danger', values: { queues: idle.map(queue => queue.name).join(', ') } });
    }
    const paused = queues.filter(queue => queue.paused);
    if (paused.length > 0) {
      alerts.push({ id: 'paused', tone: 'warn', values: { queues: paused.map(queue => queue.name).join(', ') } });
    }
    const unregistered = schedulers.filter(scheduler => scheduler.registered === false);
    if (unregistered.length > 0) {
      alerts.push({ id: 'unregistered', tone: 'warn', values: { schedulers: unregistered.map(scheduler => scheduler.id).join(', ') } });
    }
  }
  if (outbox.failing > 0) {
    alerts.push({ id: 'relay_failing', tone: 'danger', values: { count: outbox.failing } });
  }
  if (outbox.oldestDueSeconds !== null && outbox.oldestDueSeconds > LAG_WARN_SECONDS) {
    alerts.push({ id: 'lag', tone: 'warn', values: { wait: duration(outbox.oldestDueSeconds), count: outbox.due } });
  }
  if (jobs.dead > 0) {
    alerts.push({ id: 'dead', tone: 'danger', values: { count: jobs.dead } });
  }
  if (jobs.stuck > 0) {
    alerts.push({ id: 'stuck', tone: 'warn', values: { count: jobs.stuck } });
  }
  return alerts.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'danger' ? -1 : 1));
}

/** Pretty JSON for the detail sheet; strings stay as they are. */
export function json(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2) ?? 'null';
}

/** `/admin/queues?…` from filters, leaving out empty values. */
export function inspectorHref(filters: Partial<InspectorFilters>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value && !(key === 'tab' && value === 'jobs')) {
      params.set(key, value);
    }
  }
  const query = params.toString();
  return query ? `/admin/queues?${query}` : '/admin/queues';
}
