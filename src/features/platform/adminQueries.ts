import type { OutboxLag, RedisHealth } from './model';
import type { QueueBroker } from './service/broker';
import type { StorageProviderName, StorageSettingsView } from './storageModel';
import type { ChannelAlerts } from '@/features/channels';
import type { PlatformContext } from '@/server/platform';
import { and, asc, count, countDistinct, desc, eq, max } from 'drizzle-orm';
import { channelAlerts } from '@/features/channels';
import { Env } from '@/libs/Env';
import { loadKeyring } from '@/libs/KeyringEnv';
import { loadStorageConfig } from '@/libs/StorageEnv';
import { organization, orgMember, property, reservation, storageTarget } from '@/models/Schema';
import { publicOrigin } from '@/server/origin';
import { withPlatform } from '@/server/platform';
import { dateInTimeZone, daysBetween } from '@/utils/BusinessDate';
import { queueOverview } from './queries';
import { bullBroker } from './service/broker';
import { filesByTarget, listTargets } from './service/storageTargets';
import 'server-only';

// Reads for the admin overview (/admin) and storage settings (/admin/settings/storage). They span every
// organization, so they run in a system transaction behind requirePlatform().

/** A property whose business date is ahead of its calendar date, or more than a day behind it. */
type DateDrift = { orgId: string; orgName: string; propertyName: string; slug: string; businessDate: string; today: string; days: number };

export type AdminOverview = {
  generatedAt: string;
  counts: { organizations: number; suspended: number; properties: number; members: number; inHouse: number };
  storage: {
    active: { id: string; label: string; provider: StorageProviderName; lastTestOk: boolean | null } | null;
    env: boolean;
    /** A target that passed its last test but isn't active: one click from switching uploads on. */
    ready: { id: string; label: string } | null;
  };
  redis: RedisHealth;
  /** Worker connections across the queues; null when Redis doesn't say. */
  workers: number | null;
  outbox: OutboxLag;
  deadJobs: number;
  keyring: boolean;
  clerkWebhook: boolean;
  /** The latest change the Clerk webhook (or a sync) wrote to the organization or member mirror. */
  lastMirrorAt: string | null;
  dates: DateDrift[];
  /** Channels failing over 15 minutes and OTA bookings waiting over 30, across every hotel (Unit 9.5). */
  channels: ChannelAlerts;
};

export async function adminOverview(ctx: PlatformContext, broker: QueueBroker = bullBroker): Promise<AdminOverview> {
  const queues = await queueOverview(ctx, broker);
  return withPlatform(ctx, async (tx) => {
    const orgs = await tx.select({ status: organization.status, n: count() }).from(organization).groupBy(organization.status);
    const [properties] = await tx.select({ n: count() }).from(property).where(eq(property.isActive, true));
    const [members] = await tx.select({ n: countDistinct(orgMember.userId) }).from(orgMember).where(eq(orgMember.status, 'active'));
    const [inHouse] = await tx.select({ n: count() }).from(reservation).where(eq(reservation.status, 'checked_in'));
    const [active] = await tx
      .select({ id: storageTarget.id, label: storageTarget.label, provider: storageTarget.provider, lastTestOk: storageTarget.lastTestOk })
      .from(storageTarget)
      .where(eq(storageTarget.isActive, true));
    const [ready] = await tx
      .select({ id: storageTarget.id, label: storageTarget.label })
      .from(storageTarget)
      .where(and(eq(storageTarget.isActive, false), eq(storageTarget.lastTestOk, true)))
      .orderBy(desc(storageTarget.lastTestedAt))
      .limit(1);
    const [orgMirror] = await tx.select({ at: max(organization.updatedAt) }).from(organization);
    const [memberMirror] = await tx.select({ at: max(orgMember.updatedAt) }).from(orgMember);
    const props = await tx
      .select({ orgId: property.orgId, orgName: organization.name, propertyName: property.name, slug: property.slug, timezone: property.timezone, businessDate: property.currentBusinessDate })
      .from(property)
      .innerJoin(organization, eq(organization.id, property.orgId))
      .where(and(eq(property.isActive, true), eq(organization.status, 'active')))
      .orderBy(asc(organization.name), asc(property.name));

    const now = new Date();
    const dates = props.flatMap(({ timezone, ...row }) => {
      const today = dateInTimeZone(now, timezone);
      const days = daysBetween(today, row.businessDate);
      return days > 0 || days < -1 ? [{ ...row, today, days }] : [];
    });
    const lastMirror = [orgMirror?.at, memberMirror?.at].filter((at): at is Date => at instanceof Date).sort((a, b) => b.getTime() - a.getTime())[0];
    const total = (status: string) => Number(orgs.find(row => row.status === status)?.n ?? 0);
    const workers = queues.queues.some(queue => queue.workers !== null) ? queues.queues.reduce((sum, queue) => sum + (queue.workers ?? 0), 0) : null;

    return {
      generatedAt: now.toISOString(),
      counts: { organizations: total('active') + total('suspended'), suspended: total('suspended'), properties: Number(properties?.n ?? 0), members: Number(members?.n ?? 0), inHouse: Number(inHouse?.n ?? 0) },
      storage: { active: active ?? null, env: loadStorageConfig() !== null, ready: ready ?? null },
      redis: queues.redis,
      workers,
      outbox: queues.outbox,
      deadJobs: queues.jobs.dead,
      keyring: loadKeyring() !== null,
      clerkWebhook: Boolean(Env.CLERK_WEBHOOK_SIGNING_SECRET),
      lastMirrorAt: lastMirror?.toISOString() ?? null,
      dates,
      channels: await channelAlerts(tx, now),
    };
  });
}

export async function storageSettings(ctx: PlatformContext): Promise<StorageSettingsView> {
  const origin = await publicOrigin();
  const env = loadStorageConfig();
  return withPlatform(ctx, async (tx) => {
    const targets = await listTargets(tx);
    const files = await filesByTarget(tx);
    return {
      targets,
      env: { configured: env !== null, endpoint: env?.endpoint ?? null, bucket: env?.bucket ?? null, files: files.get('env') ?? 0 },
      keyring: loadKeyring() !== null,
      origin,
    };
  });
}
