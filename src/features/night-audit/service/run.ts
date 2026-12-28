import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import type { AuditStep, RetryData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { advanceBusinessDay } from '@/features/tenancy';
import { property } from '@/models/Schema';
import { recordAudit, recordSystemAudit } from '@/server/audit';
import { DomainError, translatePgError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { dateInTimeZone } from '@/utils/BusinessDate';
import { AUDIT_STEPS } from '../model';
import { nightAuditRun, nightAuditStep } from '../schema';
import { loadPrechecks, outstanding } from './prechecks';
import { STEP_RUNNERS } from './steps';
import 'server-only';

// Running a night audit (FR-14.2, FR-14.4, ADR-018, Unit 4.10). Start puts the day in `auditing` and
// queues step 1; each step is its own job, recorded on night_audit_step, and queues the next when it
// succeeds. A failing step marks the run failed; retry queues it again. The day stays `auditing` (postings
// paused) until step 5 closes it.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };

/**
 * Starts the audit of the business date. Refused while a pre-check item is neither resolved nor acknowledged,
 * and for a business date that hasn't begun yet at the property: closing it would post tomorrow's room
 * charges and move the hotel's date ahead of the calendar, which only waiting can undo (the ledger is
 * append-only). Closing today (in the evening) and catching up on past days stay allowed.
 */
export async function startNightAudit(
  ctx: TenantContext,
  tx: DbExecutor,
  audit: Audit,
  options: { trigger: 'manual' | 'scheduled'; autoAcknowledged?: number; now?: Date } = { trigger: 'manual' },
) {
  const { trigger, autoAcknowledged = 0 } = options;
  const today = dateInTimeZone(options.now ?? new Date(), ctx.timezone);
  if (ctx.businessDate > today) {
    throw new DomainError('CONFLICT', `Business date ${ctx.businessDate} hasn't started yet at the property (today there is ${today}).`, { fieldErrors: { businessDate: ['future', today] } });
  }
  const left = outstanding(await loadPrechecks(tx, ctx, ctx.businessDate));
  if (left > 0) {
    throw new DomainError('CONFLICT', `${left} pre-check items still need resolving or acknowledging.`, { fieldErrors: { prechecks: [String(left)] } });
  }
  await advanceBusinessDay(tx, ctx, ctx.businessDate, 'auditing', ctx.userId);
  const [run] = await tx
    .insert(nightAuditRun)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, businessDate: ctx.businessDate, trigger, startedBy: ctx.userId, autoAcknowledged })
    .returning({ id: nightAuditRun.id });
  await tx.insert(nightAuditStep).values(AUDIT_STEPS.map(step => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, runId: run!.id, step })));
  await emit(tx, 'night_audit.step', { propertyId: ctx.propertyId, runId: run!.id, step: AUDIT_STEPS[0] });
  await audit({ action: 'night_audit.start', entityType: 'night_audit_run', entityId: run!.id, after: { businessDate: ctx.businessDate, trigger, autoAcknowledged } });
  return { runId: run!.id };
}

/** Queues a failed run again from its failed step (FR-14.4). The steps before it stay done. */
export async function retryNightAudit(ctx: TenantContext, tx: DbExecutor, input: RetryData, audit: Audit) {
  const [run] = await tx
    .select({ id: nightAuditRun.id, status: nightAuditRun.status, businessDate: nightAuditRun.businessDate })
    .from(nightAuditRun)
    .where(and(eq(nightAuditRun.orgId, ctx.orgId), eq(nightAuditRun.propertyId, ctx.propertyId), eq(nightAuditRun.id, input.runId)))
    .for('update');
  if (!run) {
    throw new DomainError('NOT_FOUND', 'There is no such night audit at this property.');
  }
  if (run.status !== 'failed') {
    throw new DomainError('CONFLICT', 'Only a failed night audit can be retried.', { fieldErrors: { runId: [run.status] } });
  }
  const [failed] = await tx
    .update(nightAuditStep)
    .set({ status: 'pending', error: null })
    .where(and(eq(nightAuditStep.runId, run.id), eq(nightAuditStep.status, 'failed')))
    .returning({ step: nightAuditStep.step });
  await tx.update(nightAuditRun).set({ status: 'pending', error: null, finishedAt: null }).where(eq(nightAuditRun.id, run.id));
  await emit(tx, 'night_audit.step', { propertyId: ctx.propertyId, runId: run.id, step: failed!.step });
  await audit({ action: 'night_audit.retry', entityType: 'night_audit_run', entityId: run.id, after: { businessDate: run.businessDate, step: failed!.step } });
  return { runId: run.id, step: failed!.step };
}

/** The property as a context on `businessDate`, acting as `userId` (who started the run, or `system`). */
export async function propertyContext(tx: DbExecutor, scope: Scope, businessDate: string, startedBy: string): Promise<TenantContext> {
  const [row] = await tx
    .select({ slug: property.slug, name: property.name, timezone: property.timezone, currency: property.currency, fiscalCalendar: property.fiscalCalendar, country: property.country })
    .from(property)
    .where(and(eq(property.orgId, scope.orgId), eq(property.id, scope.propertyId)));
  return {
    scope: 'property',
    orgId: scope.orgId,
    propertyId: scope.propertyId,
    userId: startedBy,
    orgRole: null,
    role: null,
    impersonatorUserId: null,
    grants: [],
    requestId: crypto.randomUUID(),
    propertySlug: row!.slug,
    propertyName: row!.name,
    timezone: row!.timezone,
    currency: row!.currency,
    businessDate,
    fiscalCalendar: row!.fiscalCalendar,
    country: row!.country,
  };
}

function describe(error: unknown) {
  if (error instanceof DomainError) {
    return error.message;
  }
  const mapped = translatePgError(error);
  if (mapped) {
    return mapped.message;
  }
  // Drizzle wraps the driver's error ("Failed query: …" with the SQL and params); keep the database's message
  let current: unknown = error;
  while (current instanceof Error && current.cause instanceof Error) {
    current = current.cause;
  }
  return (current instanceof Error ? current.message : String(error)).slice(0, 1000);
}

/**
 * Runs one step of a run (the `night_audit.step` job). A step already done, or a run no longer pending or
 * running, is skipped. The step's work runs in a savepoint: on failure it is undone, and the step and run
 * are recorded failed in the job's own transaction.
 */
export async function executeStep(tx: DbExecutor, scope: Scope, runId: string, step: AuditStep) {
  const [run] = await tx
    .select({ id: nightAuditRun.id, status: nightAuditRun.status, businessDate: nightAuditRun.businessDate, startedBy: nightAuditRun.startedBy })
    .from(nightAuditRun)
    .where(and(eq(nightAuditRun.orgId, scope.orgId), eq(nightAuditRun.propertyId, scope.propertyId), eq(nightAuditRun.id, runId)))
    .for('update');
  if (!run || !['pending', 'running'].includes(run.status)) {
    return { runId, step, skipped: run?.status ?? 'missing' };
  }
  const [row] = await tx
    .select({ status: nightAuditStep.status })
    .from(nightAuditStep)
    .where(and(eq(nightAuditStep.runId, runId), eq(nightAuditStep.step, step)));
  if (!row || row.status === 'succeeded') {
    return { runId, step, skipped: row?.status ?? 'missing' };
  }

  const ctx = await propertyContext(tx, scope, run.businessDate, run.startedBy);
  // A scheduled run (Unit 4.11) acts as `system`; a started one as the user who started it
  const auditIn = (executor: DbExecutor): Audit => entry =>
    run.startedBy === 'system' ? recordSystemAudit(executor, scope, entry) : recordAudit(executor, ctx, entry);
  const audit = auditIn(tx);
  // Lets the audit post while its day is `auditing` (migration 0054); local to this transaction
  await tx.execute(sql`select set_config('stayflo.night_audit', 'on', true)`);
  await tx.update(nightAuditRun).set({ status: 'running' }).where(eq(nightAuditRun.id, runId));
  const mark = (set: PgUpdateSetSource<typeof nightAuditStep>) =>
    tx.update(nightAuditStep).set(set).where(and(eq(nightAuditStep.runId, runId), eq(nightAuditStep.step, step)));
  await mark({ status: 'running', attempts: sql`${nightAuditStep.attempts} + 1`, startedAt: new Date(), error: null });

  let output: Record<string, unknown>;
  try {
    output = await tx.transaction(sp => STEP_RUNNERS[step](sp, { ctx, audit: auditIn(sp), runId }));
  } catch (error) {
    const message = describe(error);
    await mark({ status: 'failed', error: message, finishedAt: new Date() });
    await tx.update(nightAuditRun).set({ status: 'failed', error: message, finishedAt: new Date() }).where(eq(nightAuditRun.id, runId));
    await audit({ action: 'night_audit.fail', outcome: 'succeeded', entityType: 'night_audit_run', entityId: runId, after: { step, error: message } });
    return { runId, step, failed: message };
  }

  await mark({ status: 'succeeded', output, finishedAt: new Date() });
  const next = AUDIT_STEPS[AUDIT_STEPS.indexOf(step) + 1];
  if (next) {
    await emit(tx, 'night_audit.step', { propertyId: scope.propertyId, runId, step: next });
  } else {
    await tx.update(nightAuditRun).set({ status: 'succeeded', finishedAt: new Date() }).where(and(eq(nightAuditRun.id, runId), inArray(nightAuditRun.status, ['pending', 'running'])));
    await audit({ action: 'night_audit.complete', entityType: 'night_audit_run', entityId: runId, after: { businessDate: run.businessDate } });
  }
  return { runId, step, output };
}
