'use client';

import type { PropertyAction, PropertyRef, RoomBlockRow } from './types';
import { CalendarX2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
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
import { BLOCK_TYPES, CreateBlockInput } from '../model';

/**
 * Room blocks (FR-3.3, Unit 2.4): the blocks that haven't ended, and a side sheet to block a room. Out of
 * order takes the room out of inventory and assignment; out of service only flags it. Removing ends a block
 * from the business date on. An out-of-order block can open a maintenance ticket with it, so the repair is
 * tracked and resolving the ticket puts the room back in service.
 */
export function RoomBlocks(props: {
  property: PropertyRef;
  blocks: RoomBlockRow[];
  rooms: { id: string; number: string; roomTypeCode: string }[];
  businessDate: string;
  createBlock: PropertyAction;
  removeBlock: PropertyAction;
  /** Out of order with a maintenance ticket, for users who may report one (maintenance.create); else null. */
  blockWithTicket: PropertyAction | null;
  /** Opens the new-block sheet on this room (from the housekeeping board's "Block" link). */
  initialRoomId?: string;
}) {
  const t = useTranslations('RoomBlocks');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const startOn = props.rooms.some(r => r.id === props.initialRoomId) ? props.initialRoomId : undefined;
  const [open, setOpen] = useState(startOn !== undefined);
  const [key, setKey] = useState(() => (startOn ? crypto.randomUUID() : ''));
  const [notice, setNotice] = useState<string | null>(null);
  const [removing, startRemove] = useTransition();
  const [removingId, setRemovingId] = useState<string | null>(null);
  const types: Record<(typeof BLOCK_TYPES)[number], string> = { out_of_order: t('type_out_of_order'), out_of_service: t('type_out_of_service') };
  // The last night is the one before `end` ([start, end) like stays)
  const lastNight = (end: string) => formatAd(addDays(end, -1), locale);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p role="status" className={notice ? 'text-sm' : 'sr-only'}>{notice}</p>
        <Button
          type="button"
          size="sm"
          className="ml-auto"
          onClick={() => {
            setKey(crypto.randomUUID());
            setNotice(null);
            setOpen(true);
          }}
        >
          {t('new_block')}
        </Button>
      </div>

      {props.blocks.length === 0
        ? (
            <EmptyState icon={CalendarX2} title={t('empty')} />
          )
        : (
            <div className="overflow-x-auto rounded-md border bg-card">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('caption')}</caption>
                <thead className="
                  border-b bg-muted/40 text-xs text-muted-foreground
                "
                >
                  <tr>
                    <th scope="col" className="px-4 py-2 text-left font-medium">{t('room')}</th>
                    <th scope="col" className="px-4 py-2 text-left font-medium">{t('type')}</th>
                    <th scope="col" className="px-4 py-2 text-left font-medium">{t('nights')}</th>
                    <th scope="col" className="px-4 py-2 text-left font-medium">{t('reason')}</th>
                    <th scope="col" className="px-4 py-2">
                      <span className="sr-only">
                        {t('actions')}
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {props.blocks.map(b => (
                    <tr
                      key={b.id}
                      className="
                        border-b
                        last:border-0
                      "
                    >
                      <th
                        scope="row"
                        className="px-4 py-2 text-left font-medium"
                      >
                        <span className="num">{b.roomNumber}</span>
                        <span className="
                          ml-2 num text-xs font-normal text-muted-foreground
                        "
                        >
                          {b.roomTypeCode}
                        </span>
                      </th>
                      <td className="px-4 py-2">{types[b.type]}</td>
                      <td className="px-4 py-2 num whitespace-nowrap">{addDays(b.start, 1) === b.end ? formatAd(b.start, locale) : `${formatAd(b.start, locale)} – ${lastNight(b.end)}`}</td>
                      <td className="px-4 py-2">{b.reason}</td>
                      <td className="px-4 py-2 text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={removing && removingId === b.id}
                          onClick={() => {
                            setRemovingId(b.id);
                            startRemove(async () => {
                              const result = await props.removeBlock({ ...props.property, input: { id: b.id }, idempotencyKey: crypto.randomUUID() });
                              setNotice(result.ok ? t('removed', { room: b.roomNumber }) : t('error_generic'));
                              router.refresh();
                            });
                          }}
                        >
                          {t('remove')}
                          <span className="sr-only">{` ${b.roomNumber}`}</span>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      <p className="text-xs text-muted-foreground">{t('footnote')}</p>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {open && (
            <BlockForm
              {...props}
              submissionKey={key}
              onDone={(room, ticket) => {
                setOpen(false);
                setNotice(ticket ? t('created_with_ticket', { room }) : t('created', { room }));
                router.refresh();
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

const PRIORITIES = ['urgent', 'high', 'normal', 'low'] as const;

function BlockForm(props: Parameters<typeof RoomBlocks>[0] & { submissionKey: string; onDone: (room: string, ticket: boolean) => void }) {
  const t = useTranslations('RoomBlocks');
  // A broken room is a repair to track: the ticket is on by default where the user may open one
  const [ticket, setTicket] = useState(true);
  const [priority, setPriority] = useState<(typeof PRIORITIES)[number]>('normal');
  const [values, setValues] = useState(() => ({ roomId: (props.rooms.some(r => r.id === props.initialRoomId) ? props.initialRoomId : props.rooms[0]?.id) ?? '', type: 'out_of_order' as string, from: props.businessDate, to: addDays(props.businessDate, 1), reason: '' }));
  const room = props.rooms.find(r => r.id === values.roomId);
  const withTicket = ticket && values.type === 'out_of_order' && props.blockWithTicket !== null;
  const form = useActionForm(
    CreateBlockInput,
    input => (withTicket
      ? props.blockWithTicket!({ ...props.property, input: { roomId: input.roomId, from: input.from, to: input.to, reason: input.reason, priority }, idempotencyKey: props.submissionKey })
      : props.createBlock({ ...props.property, input, idempotencyKey: props.submissionKey })),
    () => props.onDone(room?.number ?? '', withTicket),
    {
      detailKeys: ['holders', 'nights', 'date'],
      explain: (field, reason) => (field === 'reason'
        ? t('error_reason')
        : reason === 'past' ? t('error_past') : reason === 'beyond_horizon' ? t('error_horizon') : field === 'to' ? t('error_to') : undefined),
      summary: errors => (errors.roomId?.[0] === 'occupied'
        ? t('error_occupied', { holders: (errors.holders ?? []).map(h => (h === 'out_of_order' ? t('type_out_of_order') : h === 'out_of_service' ? t('type_out_of_service') : h)).join(', ') })
        : errors.roomId?.[0] === 'oversold' ? t('error_oversold') : undefined),
    },
  );
  const err = form.fieldErrors;
  const set = (field: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setValues(v => ({ ...v, [field]: event.target.value }));

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit(values);
      }}
    >
      <SheetHeader className="px-5 pt-5 pb-4">
        <SheetTitle>{t('new_block')}</SheetTitle>
        <SheetDescription>{t('sheet_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 pb-5">
        <Field id="b-room" label={t('room')} error={err.roomId}>
          <select id="b-room" className={cn(selectClass, 'num')} value={values.roomId} onChange={set('roomId')}>
            {props.rooms.map(r => <option key={r.id} value={r.id}>{`${r.number} · ${r.roomTypeCode}`}</option>)}
          </select>
        </Field>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('type')}</legend>
          {BLOCK_TYPES.map(type => (
            <label key={type} className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name="block-type"
                className="
                  mt-0.5 size-4 accent-primary
                  focus-visible:outline-2 focus-visible:outline-offset-2
                  focus-visible:outline-ring
                "
                value={type}
                checked={values.type === type}
                onChange={set('type')}
              />
              <span>
                {type === 'out_of_order' ? t('type_out_of_order') : t('type_out_of_service')}
                <span className="block text-xs text-muted-foreground">{type === 'out_of_order' ? t('hint_out_of_order') : t('hint_out_of_service')}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="grid grid-cols-2 gap-3">
          <Field id="b-from" label={t('from')} error={err.from}>
            <Input id="b-from" type="date" className="num" min={props.businessDate} value={values.from} onChange={set('from')} {...describedBy('b-from', err.from)} />
          </Field>
          <Field id="b-to" label={t('to')} hint={t('to_hint')} error={err.to}>
            <Input id="b-to" type="date" className="num" min={values.from} value={values.to} onChange={set('to')} {...describedBy('b-to', err.to, true)} />
          </Field>
        </div>
        <Field id="b-reason" label={t('reason')} error={err.reason}>
          <textarea id="b-reason" className={textareaClass} value={values.reason} onChange={set('reason')} {...describedBy('b-reason', err.reason)} />
        </Field>
        {values.type === 'out_of_order' && props.blockWithTicket && (
          <fieldset className="space-y-3 border-t pt-4">
            <legend className="sr-only">{t('ticket_legend')}</legend>
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="
                  mt-0.5 size-4 accent-primary
                  focus-visible:outline-2 focus-visible:outline-offset-2
                  focus-visible:outline-ring
                "
                checked={ticket}
                onChange={event => setTicket(event.target.checked)}
              />
              <span>
                {t('ticket')}
                <span className="block text-xs text-muted-foreground">{t('ticket_hint')}</span>
              </span>
            </label>
            {ticket && (
              <div className="pl-6">
                <Field id="b-priority" label={t('ticket_priority')}>
                  <select id="b-priority" className={selectClass} value={priority} onChange={event => setPriority(event.target.value as (typeof PRIORITIES)[number])}>
                    {PRIORITIES.map(p => <option key={p} value={p}>{t(`priority_${p}`)}</option>)}
                  </select>
                </Field>
              </div>
            )}
          </fieldset>
        )}
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending} disabled={!room}>{form.pending ? t('saving') : t('submit')}</Button>
      </SheetFooter>
    </form>
  );
}
