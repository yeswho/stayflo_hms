import type { AdminOverview } from '../adminQueries';
import { describe, expect, it } from 'vitest';
import { overviewAlerts } from './adminWords';

const healthy: AdminOverview = {
  generatedAt: '2026-12-13T10:00:00.000Z',
  counts: { organizations: 1, suspended: 0, properties: 1, members: 3, inHouse: 0 },
  storage: { active: { id: 'b2', label: 'B2', provider: 'backblaze', lastTestOk: true }, env: false, ready: null },
  redis: { ok: true, endpoint: 'r', latencyMs: 1, version: '7', uptimeSeconds: 1, usedMemory: null, maxMemory: null, clients: 1, evictionPolicy: 'noeviction' },
  workers: 2,
  outbox: { pending: 0, due: 0, waiting: 0, failing: 0, oldestDueSeconds: null, nextAvailableAt: null, dispatchedLastHour: 0, p95LagSeconds: null, lastRelayError: null },
  deadJobs: 0,
  keyring: true,
  clerkWebhook: true,
  lastMirrorAt: null,
  dates: [],
  channels: { failing: [], waiting: [] },
};

describe('admin overview alerts', () => {
  it('is quiet when everything is healthy', () => {
    expect(overviewAlerts(healthy)).toEqual([]);
  });

  it('puts missing storage and keys first, then the rest', () => {
    const alerts = overviewAlerts({
      ...healthy,
      storage: { active: null, env: false, ready: null },
      keyring: false,
      workers: 0,
      deadJobs: 2,
      clerkWebhook: false,
      dates: [
        { orgId: 'o', orgName: 'O', propertyName: 'A', slug: 'a', businessDate: '2026-12-15', today: '2026-12-13', days: 2 },
        { orgId: 'o', orgName: 'O', propertyName: 'B', slug: 'b', businessDate: '2026-12-08', today: '2026-12-13', days: -5 },
      ],
    });

    expect(alerts.map(alert => alert.id)).toEqual(['storage_none', 'keyring_missing', 'no_workers', 'dead', 'dates_ahead', 'dates_behind', 'webhook_missing']);
  });

  it('raises failing channels as danger and waiting OTA bookings as a warning (Unit 9.5)', () => {
    const alerts = overviewAlerts({
      ...healthy,
      channels: {
        failing: [{ orgId: 'o', orgName: 'O', propertyId: 'p', propertyName: 'A', propertySlug: 'a', connectionId: 'c', provider: 'channex', lastError: 'unavailable', since: '2026-12-13T09:30:00.000Z' }],
        waiting: [
          { orgId: 'o', orgName: 'O', propertyId: 'p', propertyName: 'A', propertySlug: 'a', id: 'b1', otaName: 'Booking.com', otaCode: '1', guestName: null, reason: 'unmapped_room', since: '2026-12-13T09:00:00.000Z' },
          { orgId: 'o', orgName: 'O', propertyId: 'p', propertyName: 'A', propertySlug: 'a', id: 'b2', otaName: 'Agoda', otaCode: '2', guestName: null, reason: 'no_availability', since: '2026-12-13T09:10:00.000Z' },
        ],
      },
    });

    expect(alerts).toEqual([
      { id: 'channels_failing', tone: 'danger', href: null, values: { count: 1 } },
      { id: 'channel_bookings_waiting', tone: 'warn', href: null, values: { count: 2 } },
    ]);
  });

  it('warns when the active target has not passed its test', () => {
    expect(overviewAlerts({ ...healthy, storage: { active: { id: 'b2', label: 'B2', provider: 'backblaze', lastTestOk: null }, env: true, ready: null } }))
      .toEqual([{ id: 'storage_untested', tone: 'warn', href: '/admin/settings/storage', values: { target: 'B2' } }]);
  });

  it('names the tested target that only needs switching on', () => {
    expect(overviewAlerts({ ...healthy, storage: { active: null, env: false, ready: { id: 'b2', label: 'B2' } } }))
      .toEqual([{ id: 'storage_ready', tone: 'danger', href: '/admin/settings/storage', values: { target: 'B2' } }]);
  });
});
