import * as z from 'zod';

// Housekeeping tasks (PRD FR-9.2, FR-9.3, Unit 3.2).

/** Cleaning tasks a supervisor splits between attendants; inspections stay with supervisors. */
export const CLEANING_TYPES = ['departure', 'stayover'] as const;
/** How much work a task is, for a balanced split: a departure is a full clean, a stayover a service. */
export const TASK_WEIGHT: Record<(typeof CLEANING_TYPES)[number], number> = { departure: 2, stayover: 1 };
/** Roles whose members can be given housekeeping tasks. */
export const TASK_ROLES = ['hk_attendant', 'hk_supervisor'] as const;

export const GenerateTasksInput = z.object({ date: z.iso.date() });
export type GenerateTasksData = z.output<typeof GenerateTasksInput>;

export const AssignTasksInput = z.object({
  taskIds: z.array(z.uuid()).min(1).max(500),
  /** null takes the tasks back from whoever had them. */
  userId: z.string().min(1).max(100).nullable(),
});
export type AssignTasksData = z.output<typeof AssignTasksInput>;

export const AutoSplitInput = z.object({
  date: z.iso.date(),
  userIds: z.array(z.string().min(1).max(100)).min(1).max(30).refine(ids => new Set(ids).size === ids.length, 'duplicate'),
});
export type AutoSplitData = z.output<typeof AutoSplitInput>;

export const TaskInput = z.object({ taskId: z.uuid() });
export type TaskData = z.output<typeof TaskInput>;

export const ReportIssueInput = z.object({ taskId: z.uuid(), issue: z.string().trim().min(3).max(500) });
export type ReportIssueData = z.output<typeof ReportIssueInput>;

export const SkipTaskInput = z.object({ taskId: z.uuid(), reason: z.string().trim().min(3).max(500) });
export type SkipTaskData = z.output<typeof SkipTaskInput>;

/**
 * Splits tasks, already in walking order (floor, then room), into `groups` runs of about equal weight,
 * so each attendant gets neighbouring rooms. Pure: returns the group index of each task.
 */
export function splitByWeight(weights: number[], groups: number): number[] {
  const total = weights.reduce((sum, w) => sum + w, 0);
  let before = 0;
  return weights.map((w) => {
    const middle = before + w / 2;
    before += w;
    return Math.min(groups - 1, Math.floor((middle * groups) / total));
  });
}
