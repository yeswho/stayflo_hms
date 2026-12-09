'use server';

import { action } from '@/server/action';
import { AcknowledgeInput, RetryInput, StartInput } from './model';
import { acknowledge } from './service/acknowledge';
import { retryNightAudit, startNightAudit } from './service/run';

// Night audit (/dashboard/[propertySlug]/night-audit, Unit 4.9): night_audit.run (PRD §3).

export const acknowledgePrechecks = action(
  { name: 'night_audit.acknowledge', scope: 'property', permission: 'night_audit.run', idempotent: true, input: AcknowledgeInput },
  ({ ctx, tx, input, audit }) => acknowledge(ctx, tx, input, audit),
);

export const startAudit = action(
  { name: 'night_audit.start', scope: 'property', permission: 'night_audit.run', idempotent: true, input: StartInput },
  ({ ctx, tx, audit }) => startNightAudit(ctx, tx, audit),
);

export const retryAudit = action(
  { name: 'night_audit.retry', scope: 'property', permission: 'night_audit.run', idempotent: true, input: RetryInput },
  ({ ctx, tx, input, audit }) => retryNightAudit(ctx, tx, input, audit),
);
