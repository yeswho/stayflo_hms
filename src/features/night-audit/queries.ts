import type { AuditStep } from './model';
import type { Prechecks } from './service/prechecks';
import type { DayMoney } from '@/features/reports';
import type { TenantContext } from '@/server/tenant';
import { and, desc, eq } from 'drizzle-orm';
import { dayMoney, nightAuditExportOf } from '@/features/reports';
import { businessDayStatus } from '@/features/tenancy';
import { orgMember } from '@/models/Schema';
import { withTenant } from '@/server/db';
import { dateInTimeZone } from '@/utils/BusinessDate';
import { AUDIT_STEPS } from './model';
import { nightAuditRun, nightAuditStep } from './schema';
import { loadPrechecks, outstanding } from './service/prechecks';
import 'server-only';

// Night audit reads (Unit 4.9). Money crosses to the page as minor units in strings.

export type NightAuditView = {
  businessDate: string;
  /** Today's calendar date at the property (its time zone). The audit can't close a business date after it. */
  calendarDate: string;
  /** The business day's state; null for a property without a business day row (shouldn't happen). */
  dayStatus: 'open' | 'auditing' | 'closed' | null;
  checks: Prechecks;
  /** Items neither resolved nor acknowledged. */
  outstanding: number;
  /** The property's latest run (today's, or the one that closed yesterday), with its steps in order. */
  run: AuditRunView | null;
};

export type AuditRunView = {
  id: string;
  businessDate: string;
  status: 'pending' | 'running' | 'succeeded' | 'failed';
  trigger: 'manual' | 'scheduled';
  /** Display name of who started it; null for a scheduled run. */
  startedBy: string | null;
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
  /** Pre-check items a scheduled run acknowledged itself (FR-14.3). */
  autoAcknowledged: number;
  steps: { step: AuditStep; status: 'pending' | 'running' | 'succeeded' | 'failed'; attempts: number; output: Record<string, unknown> | null; error: string | null }[];
  /** The day's night audit report (the workbook to download); null until one is queued. */
  report: { id: string; status: 'pending' | 'succeeded' | 'failed' } | null;
  /** The closed day's money in and out (Unit 15.3); null until the run succeeds. */
  money: DayMoney | null;
};

export function getNightAudit(ctx: TenantContext): Promise<NightAuditView> {
  return withTenant(ctx, async (tx) => {
    const checks = await loadPrechecks(tx, ctx, ctx.businessDate);
    const [run] = await tx
      .select({
        id: nightAuditRun.id,
        businessDate: nightAuditRun.businessDate,
        status: nightAuditRun.status,
        trigger: nightAuditRun.trigger,
        startedBy: nightAuditRun.startedBy,
        name: orgMember.displayName,
        startedAt: nightAuditRun.startedAt,
        finishedAt: nightAuditRun.finishedAt,
        error: nightAuditRun.error,
        autoAcknowledged: nightAuditRun.autoAcknowledged,
      })
      .from(nightAuditRun)
      .leftJoin(orgMember, and(eq(orgMember.orgId, nightAuditRun.orgId), eq(orgMember.userId, nightAuditRun.startedBy)))
      .where(and(eq(nightAuditRun.orgId, ctx.orgId), eq(nightAuditRun.propertyId, ctx.propertyId)))
      .orderBy(desc(nightAuditRun.startedAt))
      .limit(1);
    const steps = run
      ? await tx
          .select({ step: nightAuditStep.step, status: nightAuditStep.status, attempts: nightAuditStep.attempts, output: nightAuditStep.output, error: nightAuditStep.error })
          .from(nightAuditStep)
          .where(eq(nightAuditStep.runId, run.id))
      : [];
    const report = run ? await nightAuditExportOf(tx, ctx, run.businessDate) : null;
    const money = run?.status === 'succeeded' ? await dayMoney(tx, ctx, run.businessDate) : null;
    return {
      businessDate: ctx.businessDate,
      calendarDate: dateInTimeZone(new Date(), ctx.timezone),
      dayStatus: await businessDayStatus(tx, ctx, ctx.businessDate),
      checks,
      outstanding: outstanding(checks),
      run: run
        ? {
            id: run.id,
            businessDate: run.businessDate,
            status: run.status,
            trigger: run.trigger,
            startedBy: run.startedBy === 'system' ? null : (run.name ?? run.startedBy),
            startedAt: run.startedAt.toISOString(),
            finishedAt: run.finishedAt?.toISOString() ?? null,
            error: run.error,
            autoAcknowledged: run.autoAcknowledged,
            steps: steps.sort((a, b) => AUDIT_STEPS.indexOf(a.step) - AUDIT_STEPS.indexOf(b.step)).map(st => ({ ...st, output: st.output ?? null })),
            report,
            money,
          }
        : null,
    };
  });
}
