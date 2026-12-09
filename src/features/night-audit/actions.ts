'use server';

import { action } from '@/server/action';
import { AcknowledgeInput } from './model';
import { acknowledge } from './service/acknowledge';

// Night audit (/dashboard/[propertySlug]/night-audit, Unit 4.9): night_audit.run (PRD §3).

export const acknowledgePrechecks = action(
  { name: 'night_audit.acknowledge', scope: 'property', permission: 'night_audit.run', idempotent: true, input: AcknowledgeInput },
  ({ ctx, tx, input, audit }) => acknowledge(ctx, tx, input, audit),
);
