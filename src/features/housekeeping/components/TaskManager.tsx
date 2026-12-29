'use client';

import type { Housekeeper, TaskRow } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { ClipboardList } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { selectClass } from '@/components/form/fieldProps';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type PropertyRef = { propertySlug: string; propertyId: string };

const OPEN = new Set(['pending', 'in_progress']);
const UNASSIGNED = '';
/** The filter value for tasks nobody has yet. */
const NOBODY = '-';
const check = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

/**
 * The supervisor's task page (FR-9.2, Unit 3.2): generate the business date's tasks, split the cleaning
 * between the housekeepers on shift, then adjust by hand: each task's assignee is a select that saves on
 * change. Open tasks can be skipped with a reason (a guest declining service).
 */
export function TaskManager(props: {
  tasks: TaskRow[];
  housekeepers: Housekeeper[];
  property: PropertyRef;
  businessDate: string;
  actions: { generate: PropertyAction; assign: PropertyAction; autoSplit: PropertyAction; skip: PropertyAction };
}) {
  const t = useTranslations('HkTasks');
  const tm = useTranslations('MyTasks');
  const router = useRouter();
  const [busy, startBusy] = useTransition();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [onShift, setOnShift] = useState<string[]>(() => props.housekeepers.map(h => h.userId));
  const [filter, setFilter] = useState('');
  const [skipping, setSkipping] = useState<{ id: string; reason: string } | null>(null);
  const nameOf = new Map(props.housekeepers.map(h => [h.userId, h.name]));
  const typeWord = { departure: tm('type_departure'), stayover: tm('type_stayover'), inspection: tm('type_inspection'), turndown: tm('type_turndown') };
  const statusWord = { pending: t('status_pending'), in_progress: tm('status_in_progress'), done: tm('status_done'), inspected: tm('status_done'), skipped: tm('status_skipped') };
  const shown = props.tasks.filter(task => filter === '' || (filter === NOBODY ? task.assignedTo === null : task.assignedTo === filter));
  const unassigned = props.tasks.filter(task => OPEN.has(task.status) && task.assignedTo === null).length;

  const call = (fn: PropertyAction, input: object, onOk: (data: unknown) => string) => startBusy(async () => {
    setNotice(null);
    setError(null);
    const result = await fn({ ...props.property, input, idempotencyKey: crypto.randomUUID() });
    if (result.ok) {
      setNotice(onOk(result.data));
    } else {
      const f = result.error.fieldErrors ?? {};
      setError(f.taskIds || f.status ? t('error_closed') : f.reason ? t('error_reason') : t('error_generic'));
    }
    router.refresh();
  });

  return (
    <div className="space-y-6">
      <p role="status" className={notice ? 'text-sm' : 'sr-only'}>{notice}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <section
        aria-labelledby="plan-heading"
        className="space-y-3 rounded-md border bg-card p-4"
      >
        <h2 id="plan-heading" className="text-sm font-medium">{t('plan_heading')}</h2>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            size="sm"
            variant={props.tasks.length === 0 ? 'default' : 'outline'}
            pending={busy}
            onClick={() => call(props.actions.generate, { date: props.businessDate }, (d) => {
              const created = (d as { created: number }).created;
              return created === 0 ? t('generated_none') : t('generated', { count: created });
            })}
          >
            {t('generate')}
          </Button>
          <p className="text-xs text-muted-foreground">{t('generate_hint')}</p>
        </div>
        {props.housekeepers.length === 0
          ? <p className="text-sm text-muted-foreground">{t('no_housekeepers')}</p>
          : (
              <fieldset className="space-y-2">
                <legend className="text-sm">{t('on_shift')}</legend>
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  {props.housekeepers.map(h => (
                    <label
                      key={h.userId}
                      className="flex items-center gap-2 text-sm"
                    >
                      <input
                        type="checkbox"
                        className={check}
                        checked={onShift.includes(h.userId)}
                        onChange={event => setOnShift(list => (event.target.checked ? [...list, h.userId] : list.filter(id => id !== h.userId)))}
                      />
                      {h.name}
                    </label>
                  ))}
                </div>
                <Button
                  type="button"
                  size="sm"
                  pending={busy}
                  disabled={onShift.length === 0 || props.tasks.length === 0}
                  onClick={() => call(props.actions.autoSplit, { date: props.businessDate, userIds: props.housekeepers.map(h => h.userId).filter(id => onShift.includes(id)) }, () => t('split_done'))}
                >
                  {t('split', { count: onShift.length })}
                </Button>
                <p className="text-xs text-muted-foreground">{t('split_hint')}</p>
              </fieldset>
            )}
      </section>

      <section aria-labelledby="tasks-heading" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="tasks-heading" className="text-sm font-medium">
            {t('tasks_heading')}
            <span className="ml-2 num font-normal text-muted-foreground">{props.tasks.length}</span>
            {unassigned > 0 && (
              <span className="ml-3 text-xs font-normal text-muted-foreground">
                {t('unassigned_count', { count: unassigned })}
              </span>
            )}
          </h2>
          <label className="grid gap-1 text-xs text-muted-foreground">
            {t('filter')}
            <select className={cn(selectClass, 'w-44 text-foreground')} value={filter} onChange={event => setFilter(event.target.value)}>
              <option value="">{t('everyone')}</option>
              <option value={NOBODY}>{t('unassigned')}</option>
              {props.housekeepers.map(h => <option key={h.userId} value={h.userId}>{h.name}</option>)}
            </select>
          </label>
        </div>
        {shown.length === 0
          ? (
              <EmptyState icon={ClipboardList} title={props.tasks.length === 0 ? t('empty') : t('no_match')} />
            )
          : (
              <div className="overflow-x-auto rounded-md border bg-card">
                <table className="w-full min-w-160 text-sm">
                  <caption className="sr-only">{t('caption')}</caption>
                  <thead className="
                    border-b bg-muted/40 text-xs text-muted-foreground
                  "
                  >
                    <tr>
                      <th
                        scope="col"
                        className="px-4 py-2 text-left font-medium"
                      >
                        {t('col_room')}
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-2 text-left font-medium"
                      >
                        {t('col_task')}
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-2 text-left font-medium"
                      >
                        {t('col_assigned')}
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-2 text-left font-medium"
                      >
                        {t('col_status')}
                      </th>
                      <th scope="col" className="px-4 py-2">
                        <span className="sr-only">
                          {t('col_actions')}
                        </span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((task) => {
                      const open = OPEN.has(task.status);
                      return (
                        <tr
                          key={task.id}
                          className="
                            border-b align-top
                            last:border-0
                          "
                        >
                          <th
                            scope="row"
                            className="
                              px-4 py-2 text-left font-medium whitespace-nowrap
                            "
                          >
                            <span className="num">{task.roomNumber}</span>
                            {task.floor && (
                              <span className="
                                ml-2 text-xs font-normal text-muted-foreground
                              "
                              >
                                {tm('floor', { floor: task.floor })}
                              </span>
                            )}
                          </th>
                          <td className="px-4 py-2">
                            {typeWord[task.type]}
                            {task.guestIn && open && (
                              <span className="
                                block text-xs text-muted-foreground
                              "
                              >
                                {tm('guest_in')}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-1">
                            {open
                              ? (
                                  <select
                                    aria-label={t('assign_label', { room: task.roomNumber, task: typeWord[task.type] })}
                                    className={cn(selectClass, 'h-8 w-44')}
                                    value={task.assignedTo ?? UNASSIGNED}
                                    disabled={busy}
                                    onChange={(event) => {
                                      const userId = event.target.value || null;
                                      call(props.actions.assign, { taskIds: [task.id], userId }, () => (userId
                                        ? t('assigned', { room: task.roomNumber, name: nameOf.get(userId) ?? userId })
                                        : t('unassigned_done', { room: task.roomNumber })));
                                    }}
                                  >
                                    <option value={UNASSIGNED}>{t('unassigned')}</option>
                                    {props.housekeepers.map(h => <option key={h.userId} value={h.userId}>{h.name}</option>)}
                                  </select>
                                )
                              : <span className="inline-block py-1">{task.assignedTo ? nameOf.get(task.assignedTo) ?? task.assignedTo : '–'}</span>}
                          </td>
                          <td className="px-4 py-2">
                            <span className={cn(!open && 'text-muted-foreground')}>{task.finishedOnBoard ? tm('status_done_on_board') : statusWord[task.status]}</span>
                            {task.notes && (
                              <span className="
                                block text-xs text-muted-foreground
                              "
                              >
                                {task.notes}
                              </span>
                            )}
                            {task.issue && (
                              <span className="block text-xs font-medium">
                                {tm('issue_reported', { issue: task.issue })}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-1 text-right">
                            {open && (skipping?.id === task.id
                              ? (
                                  <form
                                    className="
                                      flex items-center justify-end gap-1
                                    "
                                    onSubmit={(event) => {
                                      event.preventDefault();
                                      call(props.actions.skip, { taskId: task.id, reason: skipping.reason }, () => t('skipped', { room: task.roomNumber }));
                                      setSkipping(null);
                                    }}
                                  >
                                    <Input
                                      aria-label={t('skip_reason', { room: task.roomNumber })}
                                      placeholder={t('skip_placeholder')}
                                      className="h-8 w-40"
                                      value={skipping.reason}
                                      onChange={event => setSkipping({ id: task.id, reason: event.target.value })}
                                    />
                                    <Button type="submit" size="sm" variant="outline" pending={busy}>{t('skip_confirm')}</Button>
                                  </form>
                                )
                              : (
                                  <Button type="button" size="sm" variant="ghost" onClick={() => setSkipping({ id: task.id, reason: '' })}>
                                    {t('skip')}
                                    <span className="sr-only">{` ${task.roomNumber}`}</span>
                                  </Button>
                                ))}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
      </section>
    </div>
  );
}
