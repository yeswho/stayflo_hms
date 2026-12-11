'use client';

import type { PropertyAction, PropertyRef, ReservationDetail, RoomChoice } from './types';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { cn } from '@/utils/Helpers';
import { formatAd } from '@/utils/nepali-date';
import { AssignRoomInput } from '../model';

export type RoomTools = {
  choices: RoomChoice[];
  /** The first night that can still change: arrival, or the business date for a stay in progress. */
  from: string;
  assign: PropertyAction;
  unassign: PropertyAction;
};

/**
 * Puts the reservation in a room (FR-7.2, Unit 2.4), or moves it from a chosen night on, which splits a
 * stay in progress across two rooms. Rooms show what holds them on the nights that would change; taken
 * ones can't be chosen. The server checks again under the room's lock.
 */
export function RoomForm(props: {
  reservation: NonNullable<ReservationDetail>;
  property: PropertyRef;
  rooms: RoomTools;
  submissionKey: string;
  onDone: (message: string) => void;
}) {
  const t = useTranslations('RoomAssignment');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const r = props.reservation;
  const { choices, from: earliest } = props.rooms;
  const [from, setFrom] = useState(earliest);
  const [roomId, setRoomId] = useState<string | null>(null);
  const [unassigning, startUnassign] = useTransition();
  const [unassignError, setUnassignError] = useState<string | null>(null);
  const hk: Record<RoomChoice['hkStatus'], string> = { clean: t('hk_clean'), dirty: t('hk_dirty'), inspected: t('hk_inspected'), pickup: t('hk_pickup') };
  const nights = Array.from({ length: daysBetween(earliest, r.departure) }, (_, i) => addDays(earliest, i));
  const chosen = choices.find(c => c.id === roomId);
  const form = useActionForm(
    AssignRoomInput,
    input => props.rooms.assign({ ...props.property, input, idempotencyKey: props.submissionKey }),
    result => props.onDone((result.data as { outOfService: boolean }).outOfService ? t('assigned_out_of_service', { room: chosen?.number ?? '' }) : t('assigned', { room: chosen?.number ?? '' })),
    {
      detailKeys: ['holders', 'nights', 'date', 'status'],
      summary: errors => (errors.roomId?.[0] === 'occupied'
        ? t('error_occupied', { holders: (errors.holders ?? []).join(', ') })
        : errors.roomId?.[0] === 'wrong_type' ? t('error_wrong_type') : errors.from ? t('error_from') : errors.status ? t('error_status') : undefined),
    },
  );

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ reservationId: r.id, roomId: roomId ?? '', from: from === earliest ? null : from });
      }}
    >
      <SheetHeader className="px-5 pt-5 pb-4">
        <SheetTitle>{r.rooms.length > 0 ? t('title_change', { number: r.confirmationNo }) : t('title_assign', { number: r.confirmationNo })}</SheetTitle>
        <SheetDescription>{t('description', { type: r.roomType.code })}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 pb-5">
        {nights.length > 1 && (
          <Field id="room-from" label={t('from')} hint={t('from_hint')}>
            <select id="room-from" className={cn(selectClass, 'num')} value={from} onChange={event => setFrom(event.target.value)} {...describedBy('room-from', undefined, true)}>
              {nights.map(n => <option key={n} value={n}>{formatAd(n, locale)}</option>)}
            </select>
          </Field>
        )}
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">{t('rooms_legend', { date: formatAd(earliest, locale) })}</legend>
          {choices.length === 0 && <p className="text-sm text-muted-foreground">{t('no_rooms')}</p>}
          <div className="divide-y rounded-md border bg-card">
            {choices.map((c) => {
              const taken = c.state === 'occupied' || c.state === 'out_of_order';
              return (
                <label
                  key={c.id}
                  className={cn(
                    'flex items-center gap-3 px-3 py-2 text-sm',
                    taken
                      ? 'text-muted-foreground'
                      : `
                        cursor-pointer
                        hover:bg-accent
                      `,
                    roomId === c.id && 'bg-accent',
                  )}
                >
                  <input
                    type="radio"
                    name="room"
                    className="
                      size-4 accent-primary
                      focus-visible:outline-2 focus-visible:outline-offset-2
                      focus-visible:outline-ring
                    "
                    value={c.id}
                    checked={roomId === c.id}
                    disabled={taken}
                    onChange={() => setRoomId(c.id)}
                  />
                  <span className="w-12 num font-medium">{c.number}</span>
                  {' '}
                  <span className="flex-1">
                    {c.state === 'occupied'
                      ? t('state_occupied', { holders: c.holders.join(', ') })
                      : c.state === 'out_of_order' ? t('state_out_of_order') : c.state === 'current' ? t('state_current') : hk[c.hkStatus]}
                    {c.outOfService && <span className="ml-2 text-xs">{` ${t('state_out_of_service')}`}</span>}
                  </span>
                  {' '}
                  {c.floor && <span className="text-xs text-muted-foreground">{t('floor', { floor: c.floor })}</span>}
                </label>
              );
            })}
          </div>
        </fieldset>
        {r.rooms.length > 0 && (
          <div className="space-y-1 border-t pt-4">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="-ml-3"
              disabled={unassigning}
              onClick={() => startUnassign(async () => {
                setUnassignError(null);
                const result = await props.rooms.unassign({ ...props.property, input: { reservationId: r.id, from: from === earliest ? null : from }, idempotencyKey: crypto.randomUUID() });
                if (result.ok) {
                  props.onDone(t('unassigned'));
                } else {
                  setUnassignError(t('error_generic'));
                }
              })}
            >
              {t('unassign')}
            </Button>
            <p className="text-xs text-muted-foreground">{t('unassign_hint')}</p>
            {unassignError && (
              <p
                role="alert"
                className="text-sm text-destructive"
              >
                {unassignError}
              </p>
            )}
          </div>
        )}
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending} disabled={!chosen}>
          {form.pending ? t('saving') : chosen ? t('submit', { room: chosen.number }) : t('submit_none')}
        </Button>
      </SheetFooter>
    </form>
  );
}
