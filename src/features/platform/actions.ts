'use server';

import type { SchedulerId } from '@/server/schedulers';
import * as z from 'zod';
import { platformAction } from '@/server/platform';
import { SCHEDULERS } from '@/server/schedulers';
import { bullBroker } from './service/broker';
import { dispatchNow, retryJobs, runSchedulerNow } from './service/manage';

// Queue dashboard writes (/admin/queues, FR-17.3): superadmin only (PRD §3, platform roles).

const MAX_BATCH = 50;

export const retryQueueJobs = platformAction({
  name: 'queue.retry',
  permission: 'platform.queue.manage',
  input: z.object({ keys: z.array(z.string().min(1).max(200)).min(1).max(MAX_BATCH) }),
}, ({ tx, input, audit }) => retryJobs(tx, bullBroker, input.keys, audit));

export const runQueueScheduler = platformAction({
  name: 'queue.scheduler_run',
  permission: 'platform.queue.manage',
  input: z.object({ id: z.enum(SCHEDULERS.map(scheduler => scheduler.id) as [SchedulerId, ...SchedulerId[]]) }),
}, ({ tx, input, audit }) => runSchedulerNow(tx, input.id, audit));

export const dispatchOutboxNow = platformAction({
  name: 'queue.dispatch_now',
  permission: 'platform.queue.manage',
  input: z.object({ ids: z.array(z.uuid()).min(1).max(MAX_BATCH) }),
}, ({ tx, input, audit }) => dispatchNow(tx, input.ids, audit));
