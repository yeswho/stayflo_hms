'use client';

import type { Inspector, InspectorFilters, JobRunView, OutboxView, QueueActions, RetryOutcome } from '../model';
import type { ActionResult } from '@/server/action';
import { Copy, FastForward, RotateCcw, Search } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { selectClass } from '@/components/form/fieldProps';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { JOB_STATUSES, JOB_TONE, OUTBOX_STATES, OUTBOX_TONE } from '../model';
import { duration, inspectorHref, json, secondsSince, utc } from './queueWords';

type Selected = { tab: 'jobs'; row: JobRunView } | { tab: 'outbox'; row: OutboxView };
type Notice = { ok: boolean; text: string };

const canRetry = (row: JobRunView) => row.status === 'failed' || row.status === 'dead';
const canDispatch = (row: OutboxView) => row.state !== 'due';

/**
 * job_run rows (every execution the worker recorded) or pending outbox rows (not yet handed to Redis), filtered
 * through the URL so a view can be shared. A row opens its payload, result and error in a side sheet; superadmins
 * retry failed and dead jobs or release waiting outbox rows, one at a time or in a selection.
 */
export function QueueInspector(props: {
  inspector: Inspector;
  filters: InspectorFilters;
  orgs: { id: string; name: string }[];
  topics: string[];
  now: string;
  canManage: boolean;
  actions: QueueActions;
}) {
  const t = useTranslations('AdminQueues');
  const router = useRouter();
  const { inspector, filters } = props;
  const [selected, setSelected] = useState<Selected | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  // A live refresh replaces the rows: show the open row's latest version when it is still listed
  const fresh: Selected | null = selected?.tab === 'jobs' && inspector.tab === 'jobs'
    ? { tab: 'jobs', row: inspector.rows.find(row => row.key === selected.row.key) ?? selected.row }
    : selected?.tab === 'outbox' && inspector.tab === 'outbox'
      ? { tab: 'outbox', row: inspector.rows.find(row => row.id === selected.row.id) ?? selected.row }
      : selected;

  const pickable: string[] = props.canManage
    ? inspector.tab === 'jobs'
      ? inspector.rows.filter(canRetry).map(row => row.key)
      : inspector.rows.filter(canDispatch).map(row => row.id)
    : [];
  const chosen = picked.filter(key => pickable.includes(key));

  const go = (next: Partial<InspectorFilters>) => {
    setPicked([]);
    router.push(inspectorHref(next), { scroll: false });
  };

  const failure = (result: Extract<ActionResult<unknown>, { ok: false }>): Notice => ({
    ok: false,
    text: result.error.fieldErrors?.redis ? t('error_redis') : result.error.code === 'FORBIDDEN' ? t('error_forbidden') : t('error_generic'),
  });

  const retry = async (keys: string[]) => {
    setBusy(true);
    const result = await props.actions.retry({ input: { keys } });
    setBusy(false);
    if (!result.ok) {
      setNotice(failure(result));
      return;
    }
    const count = (outcome: RetryOutcome['outcome']) => result.data.filter(item => item.outcome === outcome).length;
    const parts = (['revived', 'promoted', 'relay', 'queued', 'gone', 'skipped'] as const)
      .filter(outcome => count(outcome) > 0)
      .map(outcome => t(`outcome_${outcome}`, { count: count(outcome) }));
    setNotice({ ok: count('gone') + count('skipped') < result.data.length, text: parts.join(' · ') });
    setPicked([]);
    router.refresh();
  };

  const dispatch = async (ids: string[]) => {
    setBusy(true);
    const result = await props.actions.dispatch({ input: { ids } });
    setBusy(false);
    if (!result.ok) {
      setNotice(failure(result));
      return;
    }
    setNotice({ ok: true, text: t('released', { count: result.data.released }) });
    setPicked([]);
    router.refresh();
  };

  const toggle = (key: string) => setPicked(list => (list.includes(key) ? list.filter(item => item !== key) : [...list, key]));
  const allPicked = pickable.length > 0 && chosen.length === pickable.length;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <nav
          aria-label={t('inspector_tabs')}
          className="inline-flex rounded-md border bg-card p-0.5 text-sm"
        >
          {(['jobs', 'outbox'] as const).map(tab => (
            <Link
              key={tab}
              href={inspectorHref({ tab })}
              scroll={false}
              aria-current={filters.tab === tab ? 'page' : undefined}
              className={cn(
                `
                  rounded-[5px] px-3 py-1 font-medium text-muted-foreground
                  outline-none
                  hover:text-foreground
                  focus-visible:ring-2 focus-visible:ring-ring
                `,
                filters.tab === tab && 'bg-secondary text-foreground',
              )}
            >
              {t(`tab_${tab}`)}
            </Link>
          ))}
        </nav>

        <form
          key={inspectorHref(filters)}
          role="search"
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const value = (name: string) => (String(data.get(name) ?? '').trim() || undefined);
            go({
              tab: filters.tab,
              ...(filters.tab === 'jobs'
                ? { status: value('status') as InspectorFilters['status'] }
                : { state: value('state') as InspectorFilters['state'] }),
              topic: value('topic'),
              org: value('org'),
              q: value('q'),
            });
          }}
        >
          {filters.tab === 'jobs'
            ? (
                <FilterSelect name="status" label={t('filter_status')} value={filters.status} any={t('any_status')}>
                  {[...JOB_STATUSES, 'stuck' as const].map(status => <option key={status} value={status}>{t(`status_${status}`)}</option>)}
                </FilterSelect>
              )
            : (
                <FilterSelect name="state" label={t('filter_state')} value={filters.state} any={t('any_state')}>
                  {OUTBOX_STATES.map(state => <option key={state} value={state}>{t(`state_${state}`)}</option>)}
                </FilterSelect>
              )}
          <FilterSelect name="topic" label={t('filter_topic')} value={filters.topic} any={t('any_topic')}>
            {props.topics.map(topic => <option key={topic} value={topic}>{topic}</option>)}
          </FilterSelect>
          <FilterSelect name="org" label={t('filter_org')} value={filters.org} any={t('any_org')}>
            {props.orgs.map(org => <option key={org.id} value={org.id}>{org.name}</option>)}
          </FilterSelect>
          <label className="
            grid gap-1 text-xs font-medium text-muted-foreground
          "
          >
            {t('filter_search')}
            <Input
              name="q"
              defaultValue={filters.q}
              placeholder={t('search_placeholder')}
              className="h-8 w-56"
            />
          </label>
          <Button type="submit" size="sm" variant="secondary">
            <Search aria-hidden="true" />
            {t('apply')}
          </Button>
          {(filters.status || filters.state || filters.topic || filters.org || filters.q) && (
            <Button type="button" size="sm" variant="ghost" onClick={() => go({ tab: filters.tab })}>{t('clear')}</Button>
          )}
        </form>
      </div>

      {props.canManage && chosen.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
          {chosen.length > 0 && (
            inspector.tab === 'jobs'
              ? (
                  <Button type="button" size="sm" onClick={() => retry(chosen)} disabled={busy} aria-busy={busy}>
                    <RotateCcw aria-hidden="true" />
                    {t('retry_selected', { count: chosen.length })}
                  </Button>
                )
              : (
                  <Button type="button" size="sm" onClick={() => dispatch(chosen)} disabled={busy} aria-busy={busy}>
                    <FastForward aria-hidden="true" />
                    {t('dispatch_selected', { count: chosen.length })}
                  </Button>
                )
          )}
        </div>
      )}
      <p
        role="status"
        className={cn(`
          mb-2 text-xs
          empty:hidden
        `, notice?.ok === false
          ? `text-signal-danger`
          : `text-muted-foreground`)}
      >
        {notice?.text}
      </p>

      {inspector.rows.length === 0
        ? (
            <EmptyState
              icon={Search}
              title={inspector.tab === 'jobs' ? t('empty_jobs') : t('empty_outbox')}
              description={inspector.tab === 'jobs' ? t('empty_jobs_body') : t('empty_outbox_body')}
            />
          )
        : (
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full min-w-4xl text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="text-left">
                    {props.canManage && (
                      <th scope="col" className="w-9 px-3 py-2">
                        <input
                          type="checkbox"
                          className="size-4 align-middle accent-primary"
                          aria-label={t('select_all')}
                          checked={allPicked}
                          disabled={pickable.length === 0}
                          onChange={() => setPicked(allPicked ? [] : pickable)}
                        />
                      </th>
                    )}
                    <th scope="col" className="px-3 py-2 font-medium">{inspector.tab === 'jobs' ? t('col_status') : t('col_state')}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t('col_topic')}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t('col_org')}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t('col_attempts')}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{inspector.tab === 'jobs' ? t('col_updated') : t('col_available')}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t('col_error')}</th>
                  </tr>
                </thead>
                <tbody>
                  {inspector.tab === 'jobs'
                    ? inspector.rows.map(row => (
                        <tr
                          key={row.key}
                          className="
                            border-t
                            hover:bg-muted/40
                          "
                        >
                          {props.canManage && (
                            <td className="px-3 py-2">
                              {canRetry(row) && (
                                <input
                                  type="checkbox"
                                  className="size-4 align-middle accent-primary"
                                  aria-label={t('select_row', { key: row.key })}
                                  checked={picked.includes(row.key)}
                                  onChange={() => toggle(row.key)}
                                />
                              )}
                            </td>
                          )}
                          <td className="px-3 py-2">
                            <StatusBadge tone={row.stuck ? 'warn' : JOB_TONE[row.status]}>{t(`status_${row.stuck ? 'stuck' : row.status}`)}</StatusBadge>
                          </td>
                          <td className="px-3 py-2">
                            <RowButton onClick={() => setSelected({ tab: 'jobs', row })} label={t('open_row', { key: row.key })}>
                              {row.topic}
                            </RowButton>
                          </td>
                          <td className="
                            max-w-48 truncate px-3 py-2 text-muted-foreground
                          "
                          >
                            {row.orgName ?? (row.orgId ? row.orgId : t('platform'))}
                          </td>
                          <td className="px-3 py-2 text-right num">{row.maxAttempts ? `${row.attempts}/${row.maxAttempts}` : row.attempts}</td>
                          <td className="
                            px-3 py-2 num text-xs whitespace-nowrap
                            text-muted-foreground
                          "
                          >
                            {t('ago', { time: duration(secondsSince(row.updatedAt, props.now)) })}
                          </td>
                          <td className="
                            max-w-80 truncate px-3 py-2 num text-xs
                            text-muted-foreground
                          "
                          >
                            {row.lastError ?? '—'}
                          </td>
                        </tr>
                      ))
                    : inspector.rows.map(row => (
                        <tr
                          key={row.id}
                          className="
                            border-t
                            hover:bg-muted/40
                          "
                        >
                          {props.canManage && (
                            <td className="px-3 py-2">
                              {canDispatch(row) && (
                                <input
                                  type="checkbox"
                                  className="size-4 align-middle accent-primary"
                                  aria-label={t('select_row', { key: row.id })}
                                  checked={picked.includes(row.id)}
                                  onChange={() => toggle(row.id)}
                                />
                              )}
                            </td>
                          )}
                          <td className="px-3 py-2"><StatusBadge tone={OUTBOX_TONE[row.state]}>{t(`state_${row.state}`)}</StatusBadge></td>
                          <td className="px-3 py-2">
                            <RowButton onClick={() => setSelected({ tab: 'outbox', row })} label={t('open_row', { key: row.id })}>
                              {row.topic}
                            </RowButton>
                          </td>
                          <td className="
                            max-w-48 truncate px-3 py-2 text-muted-foreground
                          "
                          >
                            {row.orgName ?? (row.orgId ? row.orgId : t('platform'))}
                          </td>
                          <td className="px-3 py-2 text-right num">{row.attempts}</td>
                          <td className="
                            px-3 py-2 num text-xs whitespace-nowrap
                            text-muted-foreground
                          "
                          >
                            {secondsSince(row.availableAt, props.now) >= 0
                              ? t('ago', { time: duration(secondsSince(row.availableAt, props.now)) })
                              : t('in', { time: duration(-secondsSince(row.availableAt, props.now)) })}
                          </td>
                          <td className="
                            max-w-80 truncate px-3 py-2 num text-xs
                            text-muted-foreground
                          "
                          >
                            {row.lastError ?? '—'}
                          </td>
                        </tr>
                      ))}
                </tbody>
              </table>
            </div>
          )}

      <div className="
        mt-3 flex items-center justify-between gap-3 text-xs
        text-muted-foreground
      "
      >
        <span>{t('showing', { count: inspector.rows.length })}</span>
        <span className="flex gap-2">
          {filters.after && (
            <Button type="button" size="sm" variant="ghost" onClick={() => go({ ...filters, after: undefined })}>{t('first_page')}</Button>
          )}
          {inspector.next && (
            <Button type="button" size="sm" variant="outline" onClick={() => go({ ...filters, after: inspector.next ?? undefined })}>{t('next_page')}</Button>
          )}
        </span>
      </div>

      <Sheet open={fresh !== null} onOpenChange={open => !open && setSelected(null)}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-xl
        "
        >
          {fresh && (
            <Detail
              selected={fresh}
              now={props.now}
              canManage={props.canManage}
              busy={busy}
              onRetry={key => retry([key])}
              onDispatch={id => dispatch([id])}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function FilterSelect(props: { name: string; label: string; value: string | undefined; any: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1 text-xs font-medium text-muted-foreground">
      {props.label}
      <select
        name={props.name}
        defaultValue={props.value ?? ''}
        className={cn(selectClass, `h-8 w-auto min-w-36 text-foreground`)}
      >
        <option value="">{props.any}</option>
        {props.children}
      </select>
    </label>
  );
}

function RowButton(props: { onClick: () => void; label: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      aria-label={props.label}
      className="
        cursor-pointer rounded-sm text-left num font-medium underline-offset-4
        outline-none
        hover:underline
        focus-visible:ring-2 focus-visible:ring-ring
      "
    >
      {props.children}
    </button>
  );
}

function Detail(props: {
  selected: Selected;
  now: string;
  canManage: boolean;
  busy: boolean;
  onRetry: (key: string) => void;
  onDispatch: (id: string) => void;
}) {
  const t = useTranslations('AdminQueues');
  const { selected } = props;
  const id = selected.tab === 'jobs' ? selected.row.key : selected.row.id;
  const org = selected.row.orgName ?? selected.row.orgId ?? t('platform');

  const facts: [string, React.ReactNode, mono?: boolean][] = selected.tab === 'jobs'
    ? [
        [t('col_status'), <StatusBadge key="status" tone={selected.row.stuck ? 'warn' : JOB_TONE[selected.row.status]}>{t(`status_${selected.row.stuck ? 'stuck' : selected.row.status}`)}</StatusBadge>],
        [t('col_queue'), selected.row.queue ?? '—', true],
        [t('col_org'), org],
        [t('col_attempts'), selected.row.maxAttempts ? `${selected.row.attempts}/${selected.row.maxAttempts}` : selected.row.attempts, true],
        [t('detail_created'), utc(selected.row.createdAt), true],
        [t('col_updated'), utc(selected.row.updatedAt), true],
        [t('detail_finished'), utc(selected.row.finishedAt), true],
        [t('detail_source'), selected.row.relayed ? t('source_outbox') : t('source_scheduler')],
      ]
    : [
        [t('col_state'), <StatusBadge key="state" tone={OUTBOX_TONE[selected.row.state]}>{t(`state_${selected.row.state}`)}</StatusBadge>],
        [t('col_queue'), selected.row.queue ?? '—', true],
        [t('col_org'), org],
        [t('col_attempts'), selected.row.attempts, true],
        [t('detail_created'), utc(selected.row.createdAt), true],
        [t('col_available'), utc(selected.row.availableAt), true],
        [t('detail_dedupe'), selected.row.dedupeKey ?? '—', true],
      ];

  return (
    <>
      <SheetHeader className="border-b">
        <SheetTitle className="num">{selected.row.topic}</SheetTitle>
        <SheetDescription className="flex items-center gap-1.5">
          <span className="num text-xs break-all">{id}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-6"
            aria-label={t('copy_id')}
            onClick={() => navigator.clipboard?.writeText(id)}
          >
            <Copy aria-hidden="true" className="size-3.5" />
          </Button>
        </SheetDescription>
      </SheetHeader>

      <div className="grid gap-5 p-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          {facts.map(([label, value, mono]) => (
            <div key={label} className="contents">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className={cn('min-w-0 wrap-break-word', mono && 'num')}>{value}</dd>
            </div>
          ))}
        </dl>
        {selected.row.lastError && <Block title={t('detail_error')} body={selected.row.lastError} tone="danger" />}
        <Block title={t('detail_payload')} body={json(selected.row.payload)} />
        {selected.tab === 'jobs' && selected.row.result != null && <Block title={t('detail_result')} body={json(selected.row.result)} />}
        {selected.tab === 'jobs' && canRetry(selected.row) && !selected.row.relayed && (
          <p className="text-xs text-muted-foreground">{t('retry_scheduler_note')}</p>
        )}
      </div>

      {props.canManage && (
        <SheetFooter className="border-t">
          {selected.tab === 'jobs' && canRetry(selected.row) && (
            <Button type="button" onClick={() => props.onRetry(selected.row.key)} disabled={props.busy} aria-busy={props.busy}>
              <RotateCcw aria-hidden="true" />
              {t('retry')}
            </Button>
          )}
          {selected.tab === 'outbox' && canDispatch(selected.row) && (
            <Button type="button" onClick={() => props.onDispatch(selected.row.id)} disabled={props.busy} aria-busy={props.busy}>
              <FastForward aria-hidden="true" />
              {t('dispatch_now')}
            </Button>
          )}
        </SheetFooter>
      )}
    </>
  );
}

function Block(props: { title: string; body: string; tone?: 'danger' }) {
  return (
    <section>
      <h3 className="mb-1.5 text-xs font-medium text-muted-foreground">{props.title}</h3>
      <pre className={cn(
        `
          max-h-72 overflow-auto rounded-md border bg-muted/40 p-3 num
          text-xs/relaxed wrap-break-word whitespace-pre-wrap
        `,
        props.tone === 'danger' && `
          border-signal-danger/30 bg-signal-danger/5 text-signal-danger
        `,
      )}
      >
        {props.body}
      </pre>
    </section>
  );
}
