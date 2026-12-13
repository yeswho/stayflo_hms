import type { Inspector, InspectorFilters, JobRunView, JobStatus, JobTotals, OutboxLag, OutboxState, OutboxView, QueueOverview, SchedulerView, TopicView } from './model';
import type { QueueBroker } from './service/broker';
import type { PlatformContext } from '@/server/platform';
import type { DbExecutor } from '@/server/tx';
import { and, desc, eq, gt, ilike, isNull, lte, or, sql } from 'drizzle-orm';
import { jobRun, organization, outbox } from '@/models/Schema';
import { withPlatform } from '@/server/platform';
import { SCHEDULERS } from '@/server/schedulers';
import { isTopic, TOPICS } from '@/server/topics';
import { JOB_STATUSES, PAGE_SIZE, STUCK_AFTER_MINUTES } from './model';
import { bullBroker } from './service/broker';
import 'server-only';

// Reads for the platform queue dashboard (/admin/queues, FR-17.3). They span every org, so they run in a
// system transaction behind requirePlatform(); nothing here is tenant-scoped.

const rowsOf = <T>(result: unknown) => (result as { rows: T[] }).rows;
const iso = (value: unknown): string | null => (value == null ? null : new Date(value as string).toISOString());
const num = (value: unknown): number => Number(value ?? 0);
const queueOf = (topic: string) => (isTopic(topic) ? TOPICS[topic].queue : null);

async function outboxLag(tx: DbExecutor): Promise<OutboxLag> {
  // Pending counts use the partial index on undispatched rows; the last-hour figures scan recent rows only.
  const [pending] = rowsOf<Record<string, unknown>>(await tx.execute(sql`
    select
      count(*) as pending,
      count(*) filter (where attempts = 0 and available_at <= now()) as due,
      count(*) filter (where attempts = 0 and available_at > now()) as waiting,
      count(*) filter (where attempts > 0) as failing,
      extract(epoch from now() - min(available_at) filter (where available_at <= now())) as oldest_due_seconds,
      min(available_at) filter (where available_at > now()) as next_available_at,
      (array_agg(last_error order by available_at desc) filter (where last_error is not null))[1] as last_relay_error
    from outbox
    where dispatched_at is null
  `));
  const [hour] = rowsOf<Record<string, unknown>>(await tx.execute(sql`
    select
      count(*) as dispatched,
      percentile_cont(0.95) within group (order by extract(epoch from dispatched_at - available_at)) as p95
    from outbox
    where dispatched_at > now() - interval '1 hour'
  `));
  const p95 = hour?.p95 == null ? null : Math.max(0, Math.round(Number(hour.p95) * 10) / 10);
  return {
    pending: num(pending?.pending),
    due: num(pending?.due),
    waiting: num(pending?.waiting),
    failing: num(pending?.failing),
    oldestDueSeconds: pending?.oldest_due_seconds == null ? null : Math.max(0, Math.round(Number(pending.oldest_due_seconds))),
    nextAvailableAt: iso(pending?.next_available_at),
    dispatchedLastHour: num(hour?.dispatched),
    p95LagSeconds: p95,
    lastRelayError: (pending?.last_relay_error as string | null) ?? null,
  };
}

async function jobTotals(tx: DbExecutor): Promise<JobTotals> {
  const rows = rowsOf<{ status: JobStatus; n: unknown; stuck: unknown }>(await tx.execute(sql`
    select status, count(*) as n,
      count(*) filter (where status = 'running' and updated_at < now() - make_interval(mins => ${STUCK_AFTER_MINUTES})) as stuck
    from job_run group by status
  `));
  const totals: JobTotals = { running: 0, succeeded: 0, failed: 0, dead: 0, stuck: 0 };
  for (const row of rows) {
    totals[row.status] = num(row.n);
    totals.stuck += num(row.stuck);
  }
  return totals;
}

async function topicStats(tx: DbExecutor): Promise<TopicView[]> {
  const rows = rowsOf<{ topic: string; status: JobStatus; n: unknown; last_finished: unknown }>(await tx.execute(sql`
    select topic, status, count(*) as n, max(finished_at) as last_finished
    from job_run where updated_at > now() - interval '24 hours'
    group by topic, status
  `));
  return Object.entries(TOPICS).map(([topic, definition]) => {
    const mine = rows.filter(row => row.topic === topic);
    const count = (status: JobStatus) => num(mine.find(row => row.status === status)?.n);
    const finished = mine.map(row => iso(row.last_finished)).filter((at): at is string => at !== null).sort();
    return {
      topic,
      queue: definition.queue,
      attempts: definition.attempts,
      last24h: { succeeded: count('succeeded'), failed: count('failed'), dead: count('dead'), running: count('running') },
      lastFinishedAt: finished.at(-1) ?? null,
    };
  });
}

async function lastSchedulerRuns(tx: DbExecutor) {
  const topics = [...new Set(SCHEDULERS.map(scheduler => scheduler.topic))];
  const rows = rowsOf<{ topic: string; key: string; status: JobStatus; at: unknown; error: string | null }>(await tx.execute(sql`
    select distinct on (topic) topic, idempotency_key as key, status, updated_at as at, last_error as error
    from job_run
    where topic in (${sql.join(topics.map(topic => sql`${topic}`), sql`, `)})
    order by topic, created_at desc
  `));
  return new Map(rows.map(row => [row.topic, { key: row.key, status: row.status, at: iso(row.at)!, error: row.error }]));
}

/** Everything above the inspector: Redis, queues, schedulers, outbox lag, job totals, topics. */
export async function queueOverview(ctx: PlatformContext, broker: QueueBroker = bullBroker): Promise<QueueOverview> {
  const [snapshot, db] = await Promise.all([
    broker.snapshot(),
    withPlatform(ctx, async tx => ({
      outbox: await outboxLag(tx),
      jobs: await jobTotals(tx),
      topics: await topicStats(tx),
      lastRuns: await lastSchedulerRuns(tx),
      now: iso(rowsOf<{ now: unknown }>(await tx.execute(sql`select now() as now`))[0]?.now)!,
    })),
  ]);

  const schedulers: SchedulerView[] = SCHEDULERS.map((definition) => {
    const inRedis = snapshot.schedulers?.find(found => found.id === definition.id && found.queue === definition.queue);
    return {
      id: definition.id,
      queue: definition.queue,
      topic: definition.topic,
      pattern: definition.pattern,
      tz: definition.tz,
      registered: snapshot.schedulers ? Boolean(inRedis) : null,
      nextRunAt: inRedis?.next ? new Date(inRedis.next).toISOString() : null,
      lastRun: db.lastRuns.get(definition.topic) ?? null,
    };
  });

  return { generatedAt: db.now, redis: snapshot.redis, queues: snapshot.queues, schedulers, outbox: db.outbox, jobs: db.jobs, topics: db.topics };
}

/** `"<iso>|<key>"` → its parts; anything else is ignored. */
function cursor(after: string | undefined): { at: Date; key: string } | null {
  const [at, key] = after?.split('|') ?? [];
  const date = at ? new Date(at) : null;
  return date && key && !Number.isNaN(date.getTime()) ? { at: date, key } : null;
}

const like = (q: string) => `%${q.replace(/[\\%_]/g, char => `\\${char}`)}%`;

async function jobRows(tx: DbExecutor, filters: InspectorFilters): Promise<Inspector> {
  const stale = sql`${jobRun.updatedAt} < now() - make_interval(mins => ${STUCK_AFTER_MINUTES})`;
  const after = cursor(filters.after);
  const rows = await tx
    .select({
      key: jobRun.idempotencyKey,
      topic: jobRun.topic,
      orgId: jobRun.orgId,
      orgName: organization.name,
      status: jobRun.status,
      stuck: sql<boolean>`(${jobRun.status} = 'running' and ${stale})`,
      attempts: jobRun.attempts,
      payload: jobRun.payload,
      result: jobRun.result,
      lastError: jobRun.lastError,
      relayed: sql<boolean>`(${outbox.id} is not null)`,
      createdAt: jobRun.createdAt,
      updatedAt: jobRun.updatedAt,
      finishedAt: jobRun.finishedAt,
    })
    .from(jobRun)
    .leftJoin(organization, eq(organization.id, jobRun.orgId))
    .leftJoin(outbox, sql`${outbox.id}::text = ${jobRun.idempotencyKey}`)
    .where(and(
      filters.status === 'stuck'
        ? and(eq(jobRun.status, 'running'), stale)
        : filters.status ? eq(jobRun.status, filters.status) : undefined,
      filters.topic ? eq(jobRun.topic, filters.topic) : undefined,
      filters.org ? eq(jobRun.orgId, filters.org) : undefined,
      filters.q
        ? or(
            ilike(jobRun.idempotencyKey, like(filters.q)),
            ilike(jobRun.lastError, like(filters.q)),
            sql`${jobRun.payload}::text ilike ${like(filters.q)}`,
          )
        : undefined,
      after ? sql`(${jobRun.updatedAt}, ${jobRun.idempotencyKey}) < (${after.at.toISOString()}::timestamptz, ${after.key})` : undefined,
    ))
    .orderBy(desc(jobRun.updatedAt), desc(jobRun.idempotencyKey))
    .limit(PAGE_SIZE + 1);

  const page: JobRunView[] = rows.slice(0, PAGE_SIZE).map(row => ({
    ...row,
    stuck: Boolean(row.stuck),
    relayed: Boolean(row.relayed),
    queue: queueOf(row.topic),
    maxAttempts: isTopic(row.topic) ? TOPICS[row.topic].attempts : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  }));
  const last = page.at(-1);
  return { tab: 'jobs', rows: page, next: rows.length > PAGE_SIZE && last ? `${last.updatedAt}|${last.key}` : null };
}

function outboxState(row: { attempts: number; availableAt: Date }, now: Date): OutboxState {
  if (row.attempts > 0) {
    return 'failing';
  }
  return row.availableAt <= now ? 'due' : 'waiting';
}

async function outboxRows(tx: DbExecutor, filters: InspectorFilters): Promise<Inspector> {
  const after = cursor(filters.after);
  const now = sql`now()`;
  const rows = await tx
    .select({
      id: outbox.id,
      topic: outbox.topic,
      orgId: outbox.orgId,
      orgName: organization.name,
      payload: outbox.payload,
      dedupeKey: outbox.dedupeKey,
      attempts: outbox.attempts,
      lastError: outbox.lastError,
      availableAt: outbox.availableAt,
      createdAt: outbox.createdAt,
      now: sql<string>`now()`,
    })
    .from(outbox)
    .leftJoin(organization, eq(organization.id, outbox.orgId))
    .where(and(
      isNull(outbox.dispatchedAt),
      filters.state === 'failing' ? gt(outbox.attempts, 0) : undefined,
      filters.state === 'due' ? and(eq(outbox.attempts, 0), lte(outbox.availableAt, now)) : undefined,
      filters.state === 'waiting' ? and(eq(outbox.attempts, 0), gt(outbox.availableAt, now)) : undefined,
      filters.topic ? eq(outbox.topic, filters.topic) : undefined,
      filters.org ? eq(outbox.orgId, filters.org) : undefined,
      filters.q
        ? or(
            sql`${outbox.id}::text ilike ${like(filters.q)}`,
            ilike(outbox.dedupeKey, like(filters.q)),
            ilike(outbox.lastError, like(filters.q)),
            sql`${outbox.payload}::text ilike ${like(filters.q)}`,
          )
        : undefined,
      after ? sql`(${outbox.availableAt}, ${outbox.id}::text) > (${after.at.toISOString()}::timestamptz, ${after.key})` : undefined,
    ))
    .orderBy(outbox.availableAt, sql`${outbox.id}::text`)
    .limit(PAGE_SIZE + 1);

  const page: OutboxView[] = rows.slice(0, PAGE_SIZE).map(({ now: clock, ...row }) => ({
    ...row,
    queue: queueOf(row.topic),
    state: outboxState(row, new Date(clock)),
    availableAt: row.availableAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  }));
  const last = page.at(-1);
  return { tab: 'outbox', rows: page, next: rows.length > PAGE_SIZE && last ? `${last.availableAt}|${last.id}` : null };
}

/** The inspector: job_run rows (newest change first) or pending outbox rows (oldest first, the relay's order). */
export function inspect(ctx: PlatformContext, filters: InspectorFilters): Promise<Inspector> {
  return withPlatform(ctx, tx => (filters.tab === 'outbox' ? outboxRows(tx, filters) : jobRows(tx, filters)));
}

/** Search params → filters, dropping anything unknown (the URL is user input). */
export function parseFilters(params: Record<string, string | string[] | undefined>): InspectorFilters {
  const one = (key: string) => {
    const value = params[key];
    const text = Array.isArray(value) ? value[0] : value;
    return text?.trim() ? text.trim().slice(0, 200) : undefined;
  };
  const tab = one('tab') === 'outbox' ? 'outbox' : 'jobs';
  const status = one('status');
  const state = one('state');
  const topic = one('topic');
  return {
    tab,
    status: status === 'stuck' || (JOB_STATUSES as readonly string[]).includes(status ?? '') ? status as InspectorFilters['status'] : undefined,
    state: state === 'due' || state === 'waiting' || state === 'failing' ? state : undefined,
    topic: topic && isTopic(topic) ? topic : undefined,
    org: one('org'),
    q: one('q'),
    after: one('after'),
  };
}

/** Orgs that have job or outbox rows, for the inspector's org filter. */
export function inspectorOrgs(ctx: PlatformContext): Promise<{ id: string; name: string }[]> {
  return withPlatform(ctx, tx => tx
    .select({ id: organization.id, name: organization.name })
    .from(organization)
    .where(sql`exists (select 1 from ${jobRun} where ${jobRun.orgId} = ${organization.id})
      or exists (select 1 from ${outbox} where ${outbox.orgId} = ${organization.id} and ${outbox.dispatchedAt} is null)`)
    .orderBy(organization.name)
    .limit(500));
}
