'use client';

import type { StaffMember, TicketView, UntrackedBlock } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { Wrench } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass, textareaClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { addDays } from '@/utils/BusinessDate';
import { cn } from '@/utils/Helpers';
import { formatAd } from '@/utils/nepali-date';
import { CreateTicketInput, PRIORITIES, TicketForBlockInput, UpdateTicketInput } from '../model';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type PropertyRef = { propertySlug: string; propertyId: string };
type Status = TicketView['status'];
type Sheetful = { mode: 'new' } | { mode: 'edit'; ticket: TicketView } | { mode: 'block'; block: UntrackedBlock } | null;

const COLUMNS: Status[] = ['open', 'in_progress', 'resolved'];
const RANK = { urgent: 0, high: 1, normal: 2, low: 3 } as const;
/** The moves offered on each ticket, in reading order: forward first. */
const MOVES: Record<Status, Status[]> = { open: ['in_progress', 'resolved'], in_progress: ['resolved', 'open'], resolved: ['closed', 'in_progress'], closed: [] };
const check = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

/**
 * Maintenance tickets (FR-9.4, Unit 3.3): a board of open, in-progress and resolved tickets (kanban-lite:
 * columns of ruled lists, moved with buttons, not dragged), or the same as one table with closed ones
 * too. Anyone who may report opens a ticket in the side sheet; managers edit, move, assign and take a
 * room out of order. Urgency is in words and ink weight; colour stays for errors. Rooms out of order by a
 * plain block with no ticket are listed above, each with a way to open a ticket that takes the block over.
 */
export function MaintenanceDesk(props: {
  tickets: TicketView[];
  /** Out-of-order blocks with no ticket (blocked from the Room board or Room blocks page). */
  untracked: UntrackedBlock[];
  rooms: { id: string; number: string }[];
  staff: StaffMember[];
  property: PropertyRef;
  businessDate: string;
  can: { create: boolean; manage: boolean; block: boolean };
  actions: { create: PropertyAction; update: PropertyAction; setStatus: PropertyAction; blockRoom: PropertyAction; ticketForBlock: PropertyAction };
}) {
  const t = useTranslations('Maintenance');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [view, setView] = useState<'board' | 'list'>('board');
  const [showClosed, setShowClosed] = useState(false);
  const [sheet, setSheet] = useState<Sheetful>(null);
  const [key, setKey] = useState('');
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const nameOf = new Map(props.staff.map(s => [s.userId, s.name]));
  const statusWord: Record<Status, string> = { open: t('status_open'), in_progress: t('status_in_progress'), resolved: t('status_resolved'), closed: t('status_closed') };
  const moveWord: Record<Status, string> = { open: t('move_open'), in_progress: t('move_in_progress'), resolved: t('move_resolved'), closed: t('move_closed') };
  const priorityWord = { urgent: t('priority_urgent'), high: t('priority_high'), normal: t('priority_normal'), low: t('priority_low') };
  // Closed last, then most urgent first, then oldest first
  const sorted = [...props.tickets].sort((a, b) => Number(a.status === 'closed') - Number(b.status === 'closed') || RANK[a.priority] - RANK[b.priority] || a.createdAt.localeCompare(b.createdAt));
  const listed = sorted.filter(ticket => showClosed || ticket.status !== 'closed');

  const open = (next: Sheetful) => {
    setKey(crypto.randomUUID());
    setNotice(null);
    setError(null);
    setSheet(next);
  };
  const done = (message: string) => {
    setSheet(null);
    setNotice(message);
    router.refresh();
  };
  const move = async (ticket: TicketView, to: Status) => {
    setPending(ticket.id);
    setNotice(null);
    setError(null);
    const result = await props.actions.setStatus({ ...props.property, input: { id: ticket.id, from: ticket.status, to }, idempotencyKey: crypto.randomUUID() });
    setPending(null);
    if (result.ok) {
      const released = (result.data as { blockReleased: boolean }).blockReleased;
      setNotice(released ? t('moved_released', { title: ticket.title, status: statusWord[to] }) : t('moved', { title: ticket.title, status: statusWord[to] }));
    } else {
      setError(result.error.fieldErrors?.status ? t('error_changed') : t('error_generic'));
    }
    router.refresh();
  };

  const where = (ticket: TicketView) => (ticket.room
    ? <span className="num">{t('room', { number: ticket.room.number })}</span>
    : ticket.venue
      ? <span>{ticket.asset ? t('venue_item', { venue: ticket.venue.name, item: ticket.asset }) : ticket.venue.name}</span>
      : <span>{ticket.asset}</span>);
  const priority = (ticket: TicketView) => (
    <span className={cn(ticket.priority === 'urgent'
      ? 'font-semibold'
      : ticket.priority === 'high'
        ? `font-medium`
        : `text-muted-foreground`)}
    >
      {priorityWord[ticket.priority]}
    </span>
  );
  const outOfOrder = (ticket: TicketView) => (ticket.block
    ? <span className="block pb-1 text-xs">{t('out_of_order_until', { date: formatAd(addDays(ticket.block.to, -1), locale) })}</span>
    : ticket.blockEnded && (
      <span className="block pb-1 text-xs text-muted-foreground">
        {t('back_in_service')}
      </span>
    ));
  const nightsOf = (from: string, to: string) => (addDays(from, 1) === to
    ? formatAd(from, locale)
    : `${formatAd(from, locale)} – ${formatAd(addDays(to, -1), locale)}`);
  const buttons = (ticket: TicketView) => props.can.manage && (
    <div className="flex flex-wrap gap-1">
      {MOVES[ticket.status].map((to, n) => (
        <Button key={to} type="button" size="sm" variant={n === 0 ? 'outline' : 'ghost'} pending={pending === ticket.id} aria-label={`${moveWord[to]}: ${ticket.title}`} onClick={() => move(ticket, to)}>
          {moveWord[to]}
        </Button>
      ))}
      {ticket.status !== 'closed' && (
        <Button type="button" size="sm" variant="ghost" aria-label={`${t('edit')}: ${ticket.title}`} onClick={() => open({ mode: 'edit', ticket })}>
          {t('edit')}
        </Button>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div
          role="group"
          aria-label={t('view')}
          className="inline-flex rounded-md border bg-card p-0.5"
        >
          {(['board', 'list'] as const).map(v => (
            <Button
              key={v}
              type="button"
              size="sm"
              variant={view === v ? 'secondary' : 'ghost'}
              aria-pressed={view === v}
              className="h-7"
              onClick={() => setView(v)}
            >
              {v === 'board' ? t('view_board') : t('view_list')}
            </Button>
          ))}
        </div>
        {view === 'list' && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className={check} checked={showClosed} onChange={event => setShowClosed(event.target.checked)} />
            {t('show_closed')}
          </label>
        )}
        <Button type="button" size="sm" className="ml-auto" onClick={() => open({ mode: 'new' })}>{t('new')}</Button>
      </div>
      <p role="status" className={notice ? 'text-sm' : 'sr-only'}>{notice}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {props.untracked.length > 0 && (
        <section aria-labelledby="untracked" className="space-y-2">
          <div>
            <h2 id="untracked" className="text-sm font-medium">
              {t('untracked_title')}
              <span className="ml-2 num font-normal text-muted-foreground">{props.untracked.length}</span>
            </h2>
            <p className="text-xs text-muted-foreground">{t('untracked_hint')}</p>
          </div>
          <ul
            className="divide-y rounded-md border border-signal-warn/40 bg-card"
            aria-labelledby="untracked"
          >
            {props.untracked.map(block => (
              <li
                key={block.id}
                className="flex items-center gap-4 px-4 py-2.5 text-sm"
              >
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-baseline gap-x-3">
                    <span className="num font-medium">{t('room', { number: block.room.number })}</span>
                    <span className="num text-xs text-muted-foreground">{nightsOf(block.from, block.to)}</span>
                  </p>
                  <p className="line-clamp-2 wrap-break-word">{block.reason}</p>
                </div>
                {props.can.create && (
                  <Button type="button" size="sm" variant="outline" aria-label={`${t('open_ticket')}: ${t('room', { number: block.room.number })}`} onClick={() => open({ mode: 'block', block })}>
                    {t('open_ticket')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {view === 'board'
        ? (
            <div className="
              grid gap-4
              lg:grid-cols-3
            "
            >
              {COLUMNS.map((status) => {
                const column = sorted.filter(ticket => ticket.status === status);
                return (
                  <section
                    key={status}
                    aria-labelledby={`col-${status}`}
                    className="min-w-0"
                  >
                    <h2
                      id={`col-${status}`}
                      className="mb-2 text-sm font-medium"
                    >
                      {statusWord[status]}
                      <span className="
                        ml-2 num font-normal text-muted-foreground
                      "
                      >
                        {column.length}
                      </span>
                    </h2>
                    {column.length === 0
                      ? (
                          <p className="
                            rounded-md border border-dashed bg-card p-4 text-sm
                            text-muted-foreground
                          "
                          >
                            {t('column_empty')}
                          </p>
                        )
                      : (
                          <ul className="divide-y rounded-md border bg-card" aria-labelledby={`col-${status}`}>
                            {column.map(ticket => (
                              <li
                                key={ticket.id}
                                className="space-y-1.5 px-4 py-3 text-sm"
                              >
                                <p className="
                                  flex items-baseline justify-between gap-3
                                "
                                >
                                  <span className="font-medium">{ticket.title}</span>
                                  <span className="shrink-0 text-xs">{priority(ticket)}</span>
                                </p>
                                <p className="
                                  flex flex-wrap gap-x-3 text-xs
                                  text-muted-foreground
                                "
                                >
                                  {where(ticket)}
                                  {ticket.assignedTo && <span>{nameOf.get(ticket.assignedTo) ?? ticket.assignedTo}</span>}
                                  {ticket.fromTask && <span>{t('from_task')}</span>}
                                </p>
                                {outOfOrder(ticket)}
                                {buttons(ticket)}
                              </li>
                            ))}
                          </ul>
                        )}
                  </section>
                );
              })}
            </div>
          )
        : listed.length === 0
          ? (
              <EmptyState icon={Wrench} title={t('empty')} />
            )
          : (
              <div className="overflow-x-auto rounded-md border bg-card">
                <table className="w-full min-w-3xl text-sm">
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
                        {t('col_title')}
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-2 text-left font-medium"
                      >
                        {t('col_where')}
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-2 text-left font-medium"
                      >
                        {t('col_priority')}
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-2 text-left font-medium"
                      >
                        {t('col_status')}
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-2 text-left font-medium"
                      >
                        {t('col_assigned')}
                      </th>
                      <th scope="col" className="px-4 py-2">
                        <span className="sr-only">
                          {t('col_actions')}
                        </span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {listed.map(ticket => (
                      <tr
                        key={ticket.id}
                        className="
                          border-b align-top
                          last:border-0
                        "
                      >
                        <th
                          scope="row"
                          className="px-4 py-2 text-left font-medium"
                        >
                          {ticket.title}
                          {ticket.block && <span className="block font-normal">{outOfOrder(ticket)}</span>}
                        </th>
                        <td className="px-4 py-2 whitespace-nowrap">{where(ticket)}</td>
                        <td className="px-4 py-2">{priority(ticket)}</td>
                        <td className={cn('px-4 py-2', ticket.status === 'closed' && `
                          text-muted-foreground
                        `)}
                        >
                          {statusWord[ticket.status]}
                        </td>
                        <td className="px-4 py-2">{ticket.assignedTo ? nameOf.get(ticket.assignedTo) ?? ticket.assignedTo : '–'}</td>
                        <td className="px-4 py-1.5">{buttons(ticket)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

      <Sheet open={sheet !== null} onOpenChange={value => !value && setSheet(null)}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {sheet?.mode === 'new' && (
            <TicketForm {...props} submissionKey={key} onDone={title => done(t('created', { title }))} />
          )}
          {sheet?.mode === 'edit' && (
            <TicketForm {...props} ticket={sheet.ticket} submissionKey={key} onDone={title => done(t('saved', { title }))} />
          )}
          {sheet?.mode === 'block' && (
            <BlockTicketForm {...props} block={sheet.block} nights={nightsOf(sheet.block.from, sheet.block.to)} submissionKey={key} onDone={title => done(t('created', { title }))} />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function TicketForm(props: Parameters<typeof MaintenanceDesk>[0] & { ticket?: TicketView; submissionKey: string; onDone: (title: string) => void }) {
  const t = useTranslations('Maintenance');
  const editing = props.ticket;
  const [values, setValues] = useState(() => ({
    where: editing?.asset && !editing.room ? 'asset' : 'room',
    roomId: editing?.room?.id ?? props.rooms[0]?.id ?? '',
    asset: editing?.asset ?? '',
    title: editing?.title ?? '',
    description: editing?.description ?? '',
    priority: editing?.priority ?? 'normal' as string,
    assignedTo: editing?.assignedTo ?? '',
    block: false,
    from: props.businessDate,
    to: addDays(props.businessDate, 1),
  }));
  const set = (field: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setValues(v => ({ ...v, [field]: event.target.type === 'checkbox' ? (event.target as HTMLInputElement).checked : event.target.value }));
  const priorityWord = { urgent: t('priority_urgent'), high: t('priority_high'), normal: t('priority_normal'), low: t('priority_low') };
  const [blockError, setBlockError] = useState<string | null>(null);
  const blockSummary = (errors: Record<string, string[]>) => (errors.block?.[0] === 'forbidden'
    ? t('error_forbidden')
    : errors.roomId?.[0] === 'occupied'
      ? t('error_occupied')
      : errors.roomId?.[0] === 'oversold' ? t('error_oversold') : undefined);
  const canBlock = props.can.manage && props.can.block && values.where === 'room' && !editing?.block;
  const common = { title: values.title, description: values.description, priority: values.priority, assignedTo: props.can.manage && values.assignedTo ? values.assignedTo : null };
  const create = useActionForm(
    CreateTicketInput,
    input => props.actions.create({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(values.title.trim()),
    { detailKeys: ['holders', 'nights'], summary: blockSummary },
  );
  const update = useActionForm(
    UpdateTicketInput,
    input => props.actions.update({ ...props.property, input, idempotencyKey: props.submissionKey }),
    async () => {
      if (values.block && editing) {
        const result = await props.actions.blockRoom({ ...props.property, input: { id: editing.id, from: values.from, to: values.to }, idempotencyKey: `${props.submissionKey}-block` });
        if (!result.ok) {
          setBlockError(blockSummary(result.error.fieldErrors ?? {}) ?? t('error_generic'));
          return;
        }
      }
      props.onDone(values.title.trim());
    },
  );
  const form = editing ? update : create;
  const err = form.fieldErrors;
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setBlockError(null);
    if (editing) {
      update.submit({ id: editing.id, ...common });
    } else {
      create.submit({
        roomId: values.where === 'room' ? values.roomId || null : null,
        asset: values.where === 'asset' ? values.asset : null,
        ...common,
        block: canBlock && values.block ? { from: values.from, to: values.to } : null,
      });
    }
  };

  return (
    <form onSubmit={submit} noValidate className="flex min-h-full flex-col">
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{editing ? t('edit_title') : t('new_title')}</SheetTitle>
        <SheetDescription>{editing ? t('edit_description') : t('new_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        {!editing && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('where')}</legend>
            <div className="flex gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input type="radio" name="where" value="room" className={check} checked={values.where === 'room'} onChange={set('where')} />
                {t('where_room')}
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" name="where" value="asset" className={check} checked={values.where === 'asset'} onChange={set('where')} />
                {t('where_asset')}
              </label>
            </div>
            {values.where === 'room'
              ? (
                  <Field id="t-room" label={t('room_label')} error={err.roomId}>
                    <select id="t-room" className={cn(selectClass, 'num')} value={values.roomId} onChange={set('roomId')} {...describedBy('t-room', err.roomId)}>
                      {props.rooms.map(r => <option key={r.id} value={r.id}>{r.number}</option>)}
                    </select>
                  </Field>
                )
              : (
                  <Field id="t-asset" label={t('asset_label')} hint={t('asset_hint')} error={err.asset ?? err.roomId}>
                    <Input id="t-asset" value={values.asset} onChange={set('asset')} {...describedBy('t-asset', err.asset ?? err.roomId, true)} />
                  </Field>
                )}
          </fieldset>
        )}
        <Field id="t-title" label={t('title_label')} error={err.title}>
          <Input id="t-title" value={values.title} onChange={set('title')} {...describedBy('t-title', err.title)} />
        </Field>
        <Field id="t-description" label={t('description_label')} error={err.description}>
          <textarea id="t-description" className={textareaClass} value={values.description} onChange={set('description')} {...describedBy('t-description', err.description)} />
        </Field>
        <Field id="t-priority" label={t('priority_label')} error={err.priority}>
          <select id="t-priority" className={selectClass} value={values.priority} onChange={set('priority')}>
            {PRIORITIES.map(p => <option key={p} value={p}>{priorityWord[p]}</option>)}
          </select>
        </Field>
        {props.can.manage && (
          <Field id="t-assignee" label={t('assignee_label')} error={err.assignedTo}>
            <select id="t-assignee" className={selectClass} value={values.assignedTo} onChange={set('assignedTo')} {...describedBy('t-assignee', err.assignedTo)}>
              <option value="">{t('nobody')}</option>
              {props.staff.map(s => <option key={s.userId} value={s.userId}>{s.name}</option>)}
            </select>
          </Field>
        )}
        {canBlock && (
          <fieldset className="space-y-3 border-t pt-4">
            <legend className="sr-only">{t('block_legend')}</legend>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className={cn('mt-0.5', check)} checked={values.block} onChange={set('block')} />
              <span>
                {t('block')}
                <span className="block text-xs text-muted-foreground">{t('block_hint')}</span>
              </span>
            </label>
            {values.block && (
              <div className="grid grid-cols-2 gap-3">
                <Field id="t-from" label={t('block_from')} error={err['block.from']}>
                  <Input id="t-from" type="date" className="num" min={props.businessDate} value={values.from} onChange={set('from')} />
                </Field>
                <Field id="t-to" label={t('block_to')} hint={t('block_to_hint')} error={err['block.to']}>
                  <Input id="t-to" type="date" className="num" min={addDays(values.from, 1)} value={values.to} onChange={set('to')} {...describedBy('t-to', err['block.to'], true)} />
                </Field>
              </div>
            )}
          </fieldset>
        )}
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {(form.message ?? blockError) && (
          <p
            role="alert"
            className="text-sm text-destructive"
          >
            {form.message ?? blockError}
          </p>
        )}
        <Button type="submit" pending={form.pending}>{form.pending ? t('saving') : editing ? t('save') : t('create')}</Button>
      </SheetFooter>
    </form>
  );
}

/** A ticket for a room already out of order: its title starts as the block's reason. */
function BlockTicketForm(props: Parameters<typeof MaintenanceDesk>[0] & { block: UntrackedBlock; nights: string; submissionKey: string; onDone: (title: string) => void }) {
  const t = useTranslations('Maintenance');
  const [values, setValues] = useState(() => ({ title: props.block.reason.split('\n')[0]!.trim().slice(0, 120), description: '', priority: 'normal' as string, assignedTo: '' }));
  const set = (field: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setValues(v => ({ ...v, [field]: event.target.value }));
  const priorityWord = { urgent: t('priority_urgent'), high: t('priority_high'), normal: t('priority_normal'), low: t('priority_low') };
  const form = useActionForm(
    TicketForBlockInput,
    input => props.actions.ticketForBlock({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(values.title.trim()),
    { summary: errors => (errors.blockId?.[0] === 'has_ticket' ? t('error_has_ticket') : errors.blockId?.[0] === 'ended' ? t('error_block_ended') : undefined) },
  );
  const err = form.fieldErrors;

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ blockId: props.block.id, ...values, assignedTo: props.can.manage && values.assignedTo ? values.assignedTo : null });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('block_ticket_title', { number: props.block.room.number })}</SheetTitle>
        <SheetDescription>{t('block_ticket_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        <dl className="
          grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-md border bg-card
          px-4 py-2.5 text-sm
        "
        >
          <dt className="text-muted-foreground">{t('block_ticket_nights')}</dt>
          <dd className="num">{props.nights}</dd>
          <dt className="text-muted-foreground">{t('block_ticket_reason')}</dt>
          <dd className="wrap-break-word">{props.block.reason}</dd>
        </dl>
        <Field id="bt-title" label={t('title_label')} error={err.title}>
          <Input id="bt-title" value={values.title} onChange={set('title')} {...describedBy('bt-title', err.title)} />
        </Field>
        <Field id="bt-description" label={t('description_label')} error={err.description}>
          <textarea id="bt-description" className={textareaClass} value={values.description} onChange={set('description')} {...describedBy('bt-description', err.description)} />
        </Field>
        <Field id="bt-priority" label={t('priority_label')} error={err.priority}>
          <select id="bt-priority" className={selectClass} value={values.priority} onChange={set('priority')}>
            {PRIORITIES.map(p => <option key={p} value={p}>{priorityWord[p]}</option>)}
          </select>
        </Field>
        {props.can.manage && (
          <Field id="bt-assignee" label={t('assignee_label')} error={err.assignedTo}>
            <select id="bt-assignee" className={selectClass} value={values.assignedTo} onChange={set('assignedTo')} {...describedBy('bt-assignee', err.assignedTo)}>
              <option value="">{t('nobody')}</option>
              {props.staff.map(s => <option key={s.userId} value={s.userId}>{s.name}</option>)}
            </select>
          </Field>
        )}
        <p className="text-xs text-muted-foreground">{t('block_ticket_note')}</p>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{form.pending ? t('saving') : t('create')}</Button>
      </SheetFooter>
    </form>
  );
}
