import type { Job } from 'bullmq';
import type { OnDead } from './runJob';
import type { JobHandler } from '@/server/jobs';
import type { QueueName } from '@/server/topics';
import type { DbExecutor } from '@/server/tx';
import { createServer } from 'node:http';
import { configureSync, getConsoleSink, getJsonLinesFormatter, getLogger } from '@logtape/logtape';
import * as Sentry from '@sentry/node';
import { Queue, Worker } from 'bullmq';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Redis } from 'ioredis';
import { Pool } from 'pg';
import { loadWorkerEnv } from '@/libs/WorkerEnv';
import * as schema from '@/models/Schema';
import { jobOptions, SCHEDULERS } from '@/server/schedulers';
import { setStorageTargetSource } from '@/server/storage';
import { loadStorageTargets } from '@/server/storageTargets';
import { isTopic, QUEUES, TOPICS } from '@/server/topics';
import { anonymousTransaction } from '@/server/tx';
import { HANDLERS } from './registry';
import { relayOnce } from './relay';
import { runJob } from './runJob';

// Worker entrypoint (ADR-017, ARCHITECTURE §8): outbox relay, BullMQ consumers, /healthz, graceful shutdown.
// Run with `--conditions=react-server`: kernel modules import 'server-only', which is empty under that condition.

const env = loadWorkerEnv();

configureSync({
  sinks: { console: getConsoleSink({ formatter: getJsonLinesFormatter() }) },
  loggers: [
    { category: ['logtape', 'meta'], sinks: ['console'], lowestLevel: 'warning' },
    { category: ['worker'], sinks: ['console'], lowestLevel: env.WORKER_LOG_LEVEL },
  ],
});
const log = getLogger(['worker']);

// Dead jobs go to Sentry when SENTRY_DSN is set (Unit 7.3); /admin/queues lists them either way.
if (env.SENTRY_DSN) {
  Sentry.init({ dsn: env.SENTRY_DSN, environment: env.NODE_ENV ?? 'production', initialScope: { tags: { service: 'worker' } } });
}
const reportDead: OnDead = (job, error) => {
  log.error('Job {topic} {id} is dead after {attempts} attempts', { topic: job.topic, id: job.id, attempts: job.attempts });
  Sentry.captureException(error, {
    level: 'error',
    tags: { topic: job.topic, orgId: job.orgId ?? 'platform', jobStatus: 'dead' },
    extra: { jobId: job.id, attempts: job.attempts },
    fingerprint: ['dead-job', job.topic],
  });
};

const pool = new Pool({ connectionString: env.DATABASE_URL_DIRECT ?? env.DATABASE_URL, max: 10 });
pool.on('error', error => log.error('Database pool error: {message}', { message: error.message }));
const db = drizzle({ client: pool, schema }) as unknown as DbExecutor;
// Invoice PDFs and report exports go to the superadmin's active storage target (ADR-027)
setStorageTargetSource(() => anonymousTransaction(db, loadStorageTargets));

// BullMQ workers need maxRetriesPerRequest: null (blocking commands)
const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
connection.on('error', error => log.warn('Redis error: {message}', { message: error.message }));

const usedQueues = [...new Set(Object.values(TOPICS).map(topic => topic.queue))] as QueueName[];
const queues = Object.fromEntries(QUEUES.map(name => [name, new Queue(name, { connection })])) as Record<QueueName, Queue>;

type JobData = { orgId: string | null; payload: unknown };

async function processJob(job: Job<JobData>) {
  if (!job.id || !isTopic(job.name)) {
    throw new Error(`Unknown job ${job.name}`);
  }
  const definition = TOPICS[job.name];
  const payload = definition.payload.parse(job.data.payload);
  const outcome = await runJob(
    db,
    { id: job.id, topic: job.name, orgId: job.data.orgId, payload, maxAttempts: definition.attempts },
    HANDLERS[job.name] as JobHandler<typeof payload>,
    reportDead,
  );
  log.info('Job {topic} {id}: {status}', { topic: job.name, id: job.id, status: outcome.status });
  return outcome;
}

const workers = usedQueues.map((name) => {
  const worker = new Worker<JobData>(name, processJob, { connection, concurrency: 5 });
  worker.on('failed', (job, error) => {
    log.error('Job {topic} {id} failed (attempt {attempt}): {message}', {
      topic: job?.name,
      id: job?.id,
      attempt: job?.attemptsMade,
      message: error.message,
    });
  });
  return worker;
});

// --- Schedulers (src/server/schedulers.ts). Upserted by id, so every replica may register them; BullMQ runs each
// occurrence once. Each one only fans out: the work itself is queued through the outbox.
const schedulersReady = Promise.all(SCHEDULERS.map(scheduler => queues[scheduler.queue].upsertJobScheduler(
  scheduler.id,
  { pattern: scheduler.pattern, tz: scheduler.tz, immediately: true },
  { name: scheduler.topic, data: { orgId: null, payload: {} }, opts: jobOptions(scheduler.topic) },
))).catch(error => log.error('Scheduler registration failed: {message}', { message: error instanceof Error ? error.message : String(error) }));

// --- Outbox relay loop ---
const state = { running: true };
let wake: (() => void) | undefined;
const sleep = (ms: number) => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, ms);
  wake = () => {
    clearTimeout(timer);
    resolve();
  };
});

const relayLoop = (async () => {
  while (state.running) {
    try {
      const { dispatched, failed } = await relayOnce(db, async (job) => {
        await queues[job.queue].add(job.topic, { orgId: job.orgId, payload: job.payload }, { jobId: job.id, ...jobOptions(job.topic) });
      });
      if (dispatched + failed > 0) {
        log.debug('Relayed {dispatched}, failed {failed}', { dispatched, failed });
      }
      // A full batch means there is probably more waiting
      await sleep(dispatched === 100 ? 0 : 1_000);
    } catch (error) {
      log.error('Relay error: {message}', { message: error instanceof Error ? error.message : String(error) });
      await sleep(5_000);
    }
  }
})();

// --- Health ---
const health = createServer(async (request, response) => {
  if (request.url !== '/healthz') {
    response.writeHead(404).end();
    return;
  }
  try {
    await db.execute(sql`select 1`);
    await connection.ping();
    response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true }));
  } catch (error) {
    response.writeHead(503, { 'content-type': 'application/json' })
      .end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }));
  }
});
health.listen(env.WORKER_PORT, () => log.info('Worker started: queues {queues}, health on :{port}', { queues: usedQueues.join(','), port: env.WORKER_PORT }));

// --- Graceful shutdown: stop relaying, let in-flight jobs finish, then close connections ---
let stopping = false;
async function shutdown(signal: string) {
  if (stopping) {
    return;
  }
  stopping = true;
  log.info('{signal}: shutting down', { signal });
  state.running = false;
  wake?.();
  health.close();
  await relayLoop;
  await schedulersReady;
  await Promise.all(workers.map(worker => worker.close()));
  await Promise.all(Object.values(queues).map(queue => queue.close()));
  await connection.quit();
  await pool.end();
  // Send any dead-job reports still buffered
  await Sentry.close(2_000);
  log.info('Worker stopped');
}

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    shutdown(signal).then(() => process.exit(0), (error) => {
      log.error('Shutdown failed: {message}', { message: error instanceof Error ? error.message : String(error) });
      process.exit(1);
    });
  });
}
