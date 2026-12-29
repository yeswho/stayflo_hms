'use client';

import type { TaskRow } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { textareaClass } from '@/components/form/fieldProps';
import { StatusBadge } from '@/components/StatusBadge';
import { HK_TONE } from '@/components/statusTones';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type PropertyRef = { propertySlug: string; propertyId: string };

const OPEN = new Set(['pending', 'in_progress']);
const rank = (t: TaskRow) => (t.status === 'in_progress' ? 0 : t.status === 'pending' ? 1 : 2);

/**
 * An attendant's day on their phone (FR-9.3, Unit 3.2): their tasks for the business date, the one in
 * hand first, each with one-tap Start and Done and a way to report something that needs maintenance.
 * Touch targets are 44px; nothing animates. A finished task drops to the end, greyed.
 */
export function MyTasks(props: {
  tasks: TaskRow[];
  property: PropertyRef;
  actions: { start: PropertyAction; finish: PropertyAction; reportIssue: PropertyAction };
}) {
  const t = useTranslations('MyTasks');
  const th = useTranslations('Housekeeping');
  const router = useRouter();
  // Changes saved since the page loaded, shown until the reload brings them in
  const [saved, setSaved] = useState<Record<string, Partial<TaskRow>>>({});
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reporting, setReporting] = useState<TaskRow | null>(null);
  const tasks = props.tasks.map(task => ({ ...task, ...saved[task.id] })).sort((a, b) => rank(a) - rank(b));
  const done = tasks.filter(task => !OPEN.has(task.status)).length;
  const typeWord = { departure: t('type_departure'), stayover: t('type_stayover'), inspection: t('type_inspection'), turndown: t('type_turndown') };
  const statusWord = { dirty: th('hk_dirty'), pickup: th('hk_pickup'), clean: th('hk_clean'), inspected: th('hk_inspected') };

  const run = async (task: TaskRow, kind: 'start' | 'finish') => {
    setPending(task.id);
    setNotice(null);
    setError(null);
    const result = await props.actions[kind]({ ...props.property, input: { taskId: task.id }, idempotencyKey: crypto.randomUUID() });
    setPending(null);
    if (result.ok) {
      const data = result.data as { status: TaskRow['status']; roomStatus?: TaskRow['hkStatus'] };
      setSaved(s => ({ ...s, [task.id]: { status: data.status, ...(data.roomStatus ? { hkStatus: data.roomStatus } : {}) } }));
      setNotice(kind === 'start' ? t('started', { room: task.roomNumber }) : t('finished', { room: task.roomNumber }));
    } else {
      const f = result.error.fieldErrors ?? {};
      setError(f.guest
        ? t('error_guest_in', { room: task.roomNumber })
        : f.hkStatus
          ? t('error_not_clean', { room: task.roomNumber })
          : f.status
            ? t('error_status')
            : result.error.code === 'FORBIDDEN' ? t('error_forbidden') : t('error_generic'));
    }
    router.refresh();
  };

  return (
    <div className="mx-auto max-w-lg space-y-4">
      <p className="text-sm text-muted-foreground">
        {tasks.length === 0 ? t('none') : t('progress', { done, total: tasks.length })}
      </p>
      <p role="status" className={notice ? 'text-sm' : 'sr-only'}>{notice}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {tasks.length > 0 && (
        <ul className="divide-y rounded-md border bg-card" aria-label={t('list')}>
          {tasks.map((task) => {
            const open = OPEN.has(task.status);
            return (
              <li
                key={task.id}
                className={cn('space-y-3 p-4', !open && `text-muted-foreground`)}
              >
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="flex items-baseline gap-3">
                    <span className={cn('num text-2xl font-semibold', open && `
                      text-foreground
                    `)}
                    >
                      {task.roomNumber}
                    </span>
                    <span className="text-sm font-medium">{typeWord[task.type]}</span>
                  </h2>
                  <span className="text-xs">
                    {task.status === 'in_progress'
                      ? <span className="font-medium text-foreground">{t('status_in_progress')}</span>
                      : task.status === 'done' ? (task.finishedOnBoard ? t('status_done_on_board') : t('status_done')) : task.status === 'skipped' ? t('status_skipped') : null}
                  </span>
                </div>
                <p className="text-sm">
                  {task.floor && <span className="mr-3">{t('floor', { floor: task.floor })}</span>}
                  <StatusBadge tone={HK_TONE[task.hkStatus]}>{statusWord[task.hkStatus]}</StatusBadge>
                  <span className="ml-3 num text-xs text-muted-foreground">{task.roomTypeCode}</span>
                </p>
                {task.guestIn && open && <p className="text-sm text-destructive">{t('guest_in')}</p>}
                {task.notes && <p className="text-sm">{t('note', { note: task.notes })}</p>}
                {task.issue && <p className="text-sm">{t('issue_reported', { issue: task.issue })}</p>}
                {open && (
                  <div className="flex flex-wrap gap-2">
                    {task.status === 'pending' && (
                      <Button
                        type="button"
                        variant="outline"
                        className="h-11 flex-1"
                        pending={pending === task.id}
                        onClick={() => run(task, 'start')}
                      >
                        {t('start')}
                        <span className="sr-only">{` ${task.roomNumber}`}</span>
                      </Button>
                    )}
                    <Button type="button" className="h-11 flex-1" pending={pending === task.id} disabled={task.guestIn} onClick={() => run(task, 'finish')}>
                      {t('done')}
                      <span className="sr-only">{` ${task.roomNumber}`}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-11 w-full"
                      onClick={() => setReporting(task)}
                    >
                      {t('report')}
                      <span className="sr-only">{` ${task.roomNumber}`}</span>
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <Sheet open={reporting !== null} onOpenChange={value => !value && setReporting(null)}>
        <SheetContent side="bottom" className="gap-0">
          {reporting && (
            <IssueForm
              key={reporting.id}
              task={reporting}
              property={props.property}
              reportIssue={props.actions.reportIssue}
              onDone={(issue) => {
                setSaved(s => ({ ...s, [reporting.id]: { ...s[reporting.id], issue } }));
                setNotice(t('reported', { room: reporting.roomNumber }));
                setReporting(null);
                router.refresh();
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function IssueForm(props: { task: TaskRow; property: PropertyRef; reportIssue: PropertyAction; onDone: (issue: string) => void }) {
  const t = useTranslations('MyTasks');
  const [issue, setIssue] = useState(props.task.issue ?? '');
  const [key] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (issue.trim().length < 3) {
      setError(t('error_issue'));
      return;
    }
    setSaving(true);
    const result = await props.reportIssue({ ...props.property, input: { taskId: props.task.id, issue }, idempotencyKey: key });
    setSaving(false);
    if (result.ok) {
      props.onDone(issue.trim());
    } else {
      setError(t('error_generic'));
    }
  };

  return (
    <form onSubmit={submit} noValidate>
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('report_title', { room: props.task.roomNumber })}</SheetTitle>
        <SheetDescription>{t('report_description')}</SheetDescription>
      </SheetHeader>
      <div className="space-y-1.5 px-5 py-3">
        <label htmlFor="issue-text" className="text-sm font-medium">{t('issue_label')}</label>
        <textarea
          id="issue-text"
          className={textareaClass}
          value={issue}
          maxLength={500}
          onChange={event => setIssue(event.target.value)}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'issue-error' : undefined}
        />
        {error && <p id="issue-error" className="text-xs text-destructive">{error}</p>}
      </div>
      <SheetFooter className="border-t px-5 py-4">
        <Button type="submit" className="h-11" pending={saving}>{saving ? t('saving') : t('report_send')}</Button>
      </SheetFooter>
    </form>
  );
}
