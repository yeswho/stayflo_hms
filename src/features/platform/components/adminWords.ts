import type { AdminOverview } from '../adminQueries';
import type { OrgStatus } from '../tenantModel';
import type { Tone } from '@/components/statusTones';
import { LAG_WARN_SECONDS } from '../model';

// Alert rules for the admin overview (/admin): what needs a superadmin, most urgent first. Each id is a
// message key (`alert_<id>` and `alert_<id>_fix` in AdminOverview).

type OverviewAlertId = 'storage_none' | 'storage_ready' | 'storage_untested' | 'keyring_missing' | 'redis_down' | 'no_workers' | 'lag' | 'dead' | 'dates_ahead' | 'dates_behind' | 'webhook_missing' | 'channels_failing' | 'channel_bookings_waiting';
export type OverviewAlert = { id: OverviewAlertId; tone: 'danger' | 'warn'; href: string | null; values?: Record<string, string | number> };

export function overviewAlerts(overview: AdminOverview): OverviewAlert[] {
  const alerts: OverviewAlert[] = [];
  const { storage, redis, outbox } = overview;
  if (!storage.active && !storage.env) {
    alerts.push(storage.ready
      ? { id: 'storage_ready', tone: 'danger', href: '/admin/settings/storage', values: { target: storage.ready.label } }
      : { id: 'storage_none', tone: 'danger', href: '/admin/settings/storage' });
  } else if (storage.active && storage.active.lastTestOk !== true) {
    alerts.push({ id: 'storage_untested', tone: 'warn', href: '/admin/settings/storage', values: { target: storage.active.label } });
  }
  if (!overview.keyring) {
    alerts.push({ id: 'keyring_missing', tone: 'danger', href: null });
  }
  if (!redis.ok) {
    alerts.push({ id: 'redis_down', tone: 'danger', href: '/admin/queues', values: { endpoint: redis.endpoint } });
  } else if (overview.workers === 0) {
    alerts.push({ id: 'no_workers', tone: 'danger', href: '/admin/queues' });
  }
  if (outbox.oldestDueSeconds !== null && outbox.oldestDueSeconds > LAG_WARN_SECONDS) {
    alerts.push({ id: 'lag', tone: 'warn', href: '/admin/queues?tab=outbox', values: { count: outbox.due } });
  }
  if (overview.deadJobs > 0) {
    alerts.push({ id: 'dead', tone: 'warn', href: '/admin/queues?status=dead', values: { count: overview.deadJobs } });
  }
  const ahead = overview.dates.filter(date => date.days > 0).length;
  const behind = overview.dates.length - ahead;
  if (ahead > 0) {
    alerts.push({ id: 'dates_ahead', tone: 'warn', href: null, values: { count: ahead } });
  }
  if (behind > 0) {
    alerts.push({ id: 'dates_behind', tone: 'warn', href: null, values: { count: behind } });
  }
  if (overview.channels.failing.length > 0) {
    alerts.push({ id: 'channels_failing', tone: 'danger', href: null, values: { count: overview.channels.failing.length } });
  }
  if (overview.channels.waiting.length > 0) {
    alerts.push({ id: 'channel_bookings_waiting', tone: 'warn', href: null, values: { count: overview.channels.waiting.length } });
  }
  if (!overview.clerkWebhook) {
    alerts.push({ id: 'webhook_missing', tone: 'warn', href: null });
  }
  return alerts;
}

/** A text link in the admin tables: underlined on hover, a visible ring on keyboard focus. */
export const adminLink = `
  rounded-sm underline-offset-4
  hover:underline
  focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none
`;

/** How each organization status reads in the admin tables: only the exception is coloured. */
export const ORG_TONE: Record<OrgStatus, Tone> = { active: 'neutral', suspended: 'danger', deleted: 'neutral' };
