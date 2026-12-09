'use server';

import { action } from '@/server/action';
import { AssignTasksInput, AutoSplitInput, GenerateTasksInput, ReportIssueInput, SkipTaskInput, TaskInput } from './model';
import * as tasks from './service/tasks';

// Housekeeping tasks (Unit 3.2). Supervisors generate, assign, split and skip (hk.assign); whoever does
// the work starts, finishes and reports issues (hk.update_status; attendants only on their own tasks).

export const generateTasks = action(
  { name: 'hk_task.generate', scope: 'property', permission: 'hk.assign', input: GenerateTasksInput, idempotent: true },
  ({ ctx, tx, input, audit }) => tasks.generateTasks(ctx, tx, input, audit),
);

export const assignTasks = action(
  { name: 'hk_task.assign', scope: 'property', permission: 'hk.assign', input: AssignTasksInput, idempotent: true },
  ({ ctx, tx, input, audit }) => tasks.assignTasks(ctx, tx, input, audit),
);

export const autoSplitTasks = action(
  { name: 'hk_task.auto_split', scope: 'property', permission: 'hk.assign', input: AutoSplitInput, idempotent: true },
  ({ ctx, tx, input, audit }) => tasks.autoSplit(ctx, tx, input, audit),
);

export const skipTask = action(
  { name: 'hk_task.skip', scope: 'property', permission: 'hk.assign', input: SkipTaskInput, idempotent: true },
  ({ ctx, tx, input, audit }) => tasks.skipTask(ctx, tx, input, audit),
);

export const startTask = action(
  { name: 'hk_task.start', scope: 'property', permission: 'hk.update_status', input: TaskInput, idempotent: true },
  ({ ctx, tx, input, audit }) => tasks.startTask(ctx, tx, input, audit),
);

export const finishTask = action(
  { name: 'hk_task.done', scope: 'property', permission: 'hk.update_status', input: TaskInput, idempotent: true },
  ({ ctx, tx, input, audit }) => tasks.finishTask(ctx, tx, input, audit),
);

export const reportIssue = action(
  { name: 'hk_task.issue', scope: 'property', permission: 'hk.update_status', input: ReportIssueInput, idempotent: true },
  ({ ctx, tx, input, audit }) => tasks.reportIssue(ctx, tx, input, audit),
);
