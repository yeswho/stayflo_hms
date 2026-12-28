'use client';

import type { ChannelBookingQueue, ChannelBookingRow } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { DualDate } from '@/components/DualDate';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass, textareaClass } from '@/components/form/fieldProps';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { daysBetween } from '@/utils/BusinessDate';
import { cn } from '@/utils/Helpers';
import { formatMoney, toMinor } from '@/utils/money';
import { formatAd, formatInstant } from '@/utils/nepali-date';
import { ATTENTION_REASONS } from '../model';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type Outcome = { status: 'applied' | 'needs_attention' | 'rejected'; reason: string | null };
type Contact = { firstName: string; lastName: string; email: string | null; phone: string | null; country: string | null; notes: string | null; card: { type: string | null; last4: string | null } | null };

const reasonKey = (reason: string | null) =>
  `reason_${(ATTENTION_REASONS as readonly string[]).includes(reason ?? '') ? reason as (typeof ATTENTION_REASONS)[number] : 'unreadable'}` as const;

/** How staff resolved a booking, as `channel_booking.resolution` stores it. */
const RESOLUTIONS = ['retry', 'room_type', 'overbook', 'reject'] as const;
type Resolution = (typeof RESOLUTIONS)[number];

const link = `
  font-medium underline-offset-4
  hover:underline
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

/**
 * OTA bookings (Unit 9.4, FR-21.5): what the channel sent that couldn't be booked, oldest first, each
 * resolved in a side sheet; then the latest bookings that went through. Nothing here is ever forced past
 * the inventory rules: overbooking raises the allowance on purpose, with a reason.
 */
export function ChannelBookings(props: {
  queue: ChannelBookingQueue;
  property: { propertySlug: string; propertyId: string };
  timezone: string;
  calendar: FiscalCalendar;
  can: { resolve: boolean; overbook: boolean; decline: boolean; contact: boolean; settings: boolean };
  actions: { retry: PropertyAction; bookAs: PropertyAction; overbook: PropertyAction; decline: PropertyAction; reveal: PropertyAction };
}) {
  const t = useTranslations('ChannelBookings');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const [open, setOpen] = useState<ChannelBookingRow | null>(null);
  const [key, setKey] = useState('');
  const { attention, recent } = props.queue;
  const when = (iso: string) => formatInstant(iso, locale, props.timezone);
  const stay = (row: ChannelBookingRow) => (row.arrival && row.departure
    ? `${formatAd(row.arrival, locale)} → ${formatAd(row.departure, locale)}`
    : '—');
  const money = (row: ChannelBookingRow) => (row.amount && row.currency ? formatMoney(toMinor(row.amount, row.currency), row.currency, locale) : '—');

  if (!props.queue.connected && attention.length === 0 && recent.length === 0) {
    return (
      <div className="rounded-md border bg-card px-5 py-8 text-sm">
        <p className="font-medium">{t('not_connected_title')}</p>
        <p className="mt-1 text-muted-foreground">{t('not_connected_body')}</p>
        {props.can.settings && (
          <Link className={cn(link, 'mt-3 inline-block')} href={`/dashboard/${props.property.propertySlug}/settings/channels`}>{t('not_connected_link')}</Link>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-10">
      <section aria-labelledby="attention-heading" className="space-y-3">
        <div className="flex items-baseline justify-between gap-4">
          <h2 id="attention-heading" className="text-base font-medium">
            {t('attention_title')}
            {' '}
            <span className="ml-1 num text-muted-foreground">{attention.length}</span>
          </h2>
        </div>
        {attention.length === 0
          ? (
              <p className="
                rounded-md border bg-card px-5 py-6 text-sm
                text-muted-foreground
              "
              >
                {t('attention_empty')}
              </p>
            )
          : (
              <div className="overflow-x-auto rounded-md border bg-card">
                <table className="w-full min-w-4xl text-sm">
                  <caption className="sr-only">{t('attention_caption')}</caption>
                  <thead className="
                    border-b bg-muted/40 text-left text-xs text-muted-foreground
                  "
                  >
                    <tr>
                      <th scope="col" className="px-4 py-2 font-medium">{t('col_booking')}</th>
                      <th scope="col" className="px-4 py-2 font-medium">{t('col_guest')}</th>
                      <th scope="col" className="px-4 py-2 font-medium">{t('col_stay')}</th>
                      <th
                        scope="col"
                        className="px-4 py-2 text-right font-medium"
                      >
                        {t('col_amount')}
                      </th>
                      <th scope="col" className="px-4 py-2 font-medium">{t('col_reason')}</th>
                      <th scope="col" className="px-4 py-2 font-medium">{t('col_received')}</th>
                      <th scope="col" className="px-4 py-2">
                        <span className="sr-only">
                          {t('col_actions')}
                        </span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {attention.map(row => (
                      <tr key={row.id}>
                        <td className="px-4 py-2">
                          <span className="block">{row.otaName ?? '—'}</span>
                          <span className="
                            block num text-xs whitespace-nowrap
                            text-muted-foreground
                          "
                          >
                            {row.otaCode ?? row.bookingId}
                          </span>
                        </td>
                        <td className="px-4 py-2">{row.guestName ?? '—'}</td>
                        <td className="px-4 py-2 num whitespace-nowrap">
                          {stay(row)}
                          {row.rooms && row.rooms > 1 && (
                            <span className="
                              block text-xs text-muted-foreground
                            "
                            >
                              {t('rooms', { count: row.rooms })}
                            </span>
                          )}
                        </td>
                        <td className="
                          px-4 py-2 text-right num whitespace-nowrap
                        "
                        >
                          {money(row)}
                        </td>
                        <td className="min-w-56 px-4 py-2 text-destructive">{t(reasonKey(row.reason))}</td>
                        <td className="
                          px-4 py-2 num whitespace-nowrap text-muted-foreground
                        "
                        >
                          {when(row.receivedAt)}
                        </td>
                        <td className="px-4 py-2 text-right">
                          {props.can.resolve && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setKey(crypto.randomUUID());
                                setOpen(row);
                              }}
                            >
                              {t('resolve')}
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
      </section>

      <section aria-labelledby="recent-heading" className="space-y-3">
        <h2 id="recent-heading" className="text-base font-medium">{t('recent_title')}</h2>
        {recent.length === 0
          ? (
              <p className="
                rounded-md border bg-card px-5 py-6 text-sm
                text-muted-foreground
              "
              >
                {t('recent_empty')}
              </p>
            )
          : (
              <div className="overflow-x-auto rounded-md border bg-card">
                <table className="w-full min-w-176 text-sm">
                  <caption className="sr-only">{t('recent_caption')}</caption>
                  <thead className="
                    border-b bg-muted/40 text-left text-xs text-muted-foreground
                  "
                  >
                    <tr>
                      <th scope="col" className="px-4 py-2 font-medium">{t('col_received')}</th>
                      <th scope="col" className="px-4 py-2 font-medium">{t('col_booking')}</th>
                      <th scope="col" className="px-4 py-2 font-medium">{t('col_guest')}</th>
                      <th scope="col" className="px-4 py-2 font-medium">{t('col_stay')}</th>
                      <th scope="col" className="px-4 py-2 font-medium">{t('col_change')}</th>
                      <th scope="col" className="px-4 py-2 font-medium">{t('col_reservation')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {recent.map(row => (
                      <tr key={row.id}>
                        <td className="
                          px-4 py-2 num whitespace-nowrap text-muted-foreground
                        "
                        >
                          {when(row.receivedAt)}
                        </td>
                        <td className="px-4 py-2">
                          <span className="block">{row.otaName ?? '—'}</span>
                          <span className="
                            block num text-xs whitespace-nowrap
                            text-muted-foreground
                          "
                          >
                            {row.otaCode ?? row.bookingId}
                          </span>
                        </td>
                        <td className="px-4 py-2">{row.guestName ?? '—'}</td>
                        <td className="px-4 py-2 num whitespace-nowrap">{stay(row)}</td>
                        <td className="px-4 py-2">
                          {row.kind ? t(`kind_${row.kind}`) : '—'}
                          <span className={cn('block text-xs', row.status === 'rejected'
                            ? `text-destructive`
                            : `text-muted-foreground`)}
                          >
                            {t(`status_${row.status}`)}
                            {row.resolution && (RESOLUTIONS as readonly string[]).includes(row.resolution) && ` · ${t(`resolution_${row.resolution as Resolution}`)}`}
                          </span>
                        </td>
                        <td className="px-4 py-2">
                          {row.reservations.length === 0
                            ? <span className="text-muted-foreground">—</span>
                            : row.reservations.map(r => (
                                <Link
                                  key={r.id}
                                  className={cn(link, `
                                    block num whitespace-nowrap
                                  `)}
                                  href={`/dashboard/${props.property.propertySlug}/reservations/${r.id}`}
                                >
                                  {r.confirmationNo}
                                </Link>
                              ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
      </section>

      <Sheet open={open !== null} onOpenChange={next => !next && setOpen(null)}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {open && (
            <ResolveSheet
              key={key}
              row={open}
              stay={stay(open)}
              money={money(open)}
              received={when(open.receivedAt)}
              calendar={props.calendar}
              queue={props.queue}
              property={props.property}
              can={props.can}
              actions={props.actions}
              submissionKey={key}
              onDone={() => setOpen(null)}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function ResolveSheet(props: {
  row: ChannelBookingRow;
  stay: string;
  money: string;
  received: string;
  calendar: FiscalCalendar;
  queue: ChannelBookingQueue;
  property: { propertySlug: string; propertyId: string };
  can: { overbook: boolean; decline: boolean; contact: boolean };
  actions: { retry: PropertyAction; bookAs: PropertyAction; overbook: PropertyAction; decline: PropertyAction; reveal: PropertyAction };
  submissionKey: string;
  onDone: () => void;
}) {
  const t = useTranslations('ChannelBookings');
  const router = useRouter();
  const { row } = props;
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [contact, setContact] = useState<Contact | null>(null);
  const types = props.queue.choices.roomTypes.filter(type => type.isActive);
  const plans = props.queue.choices.plans.filter(plan => plan.isActive);
  const [roomTypeId, setRoomTypeId] = useState(types[0]?.id ?? '');
  const [ratePlanId, setRatePlanId] = useState(plans[0]?.id ?? '');
  const [overbookReason, setOverbookReason] = useState('');
  const [declineReason, setDeclineReason] = useState('');
  const [errors, setErrors] = useState<Record<string, boolean>>({});
  const nights = row.arrival && row.departure ? daysBetween(row.arrival, row.departure) : null;

  const run = (which: string, action: PropertyAction, input: object) => {
    setMessage(null);
    setBusy(which);
    start(async () => {
      // One key per sheet and kind of resolve: a double click is one resolve, a second kind is its own
      const result = await action({ ...props.property, input: { id: row.id, ...input }, idempotencyKey: `${props.submissionKey}:${which}` });
      setBusy(null);
      if (!result.ok) {
        setMessage(result.error.code === 'FORBIDDEN' ? t('forbidden') : result.error.code === 'CONFLICT' ? t('conflict') : t('failed'));
        return;
      }
      const outcome = result.data as Outcome;
      if (outcome.status === 'needs_attention') {
        setMessage(t('still_waiting', { reason: t(reasonKey(outcome.reason)) }));
        router.refresh();
        return;
      }
      props.onDone();
      router.refresh();
    });
  };
  const withReason = (which: 'overbook' | 'decline', reason: string, action: PropertyAction) => {
    if (reason.trim().length < 3) {
      setErrors(e => ({ ...e, [which]: true }));
      return;
    }
    setErrors(e => ({ ...e, [which]: false }));
    run(which, action, { reason: reason.trim() });
  };

  return (
    <div className="flex min-h-full flex-col">
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>
          {row.otaName ?? t('ota')}
          {' '}
          <span className="ml-1 num font-normal text-muted-foreground">{row.otaCode ?? row.bookingId}</span>
        </SheetTitle>
        <SheetDescription className="text-destructive">{t(reasonKey(row.reason))}</SheetDescription>
      </SheetHeader>

      <dl className="
        grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 px-5 py-4 text-sm
      "
      >
        <dt className="text-muted-foreground">{t('col_guest')}</dt>
        <dd>{row.guestName ?? '—'}</dd>
        <dt className="text-muted-foreground">{t('arrival')}</dt>
        <dd className="num">{row.arrival ? <DualDate date={row.arrival} calendar={props.calendar} /> : '—'}</dd>
        <dt className="text-muted-foreground">{t('departure')}</dt>
        <dd className="num">
          {row.departure ? <DualDate date={row.departure} calendar={props.calendar} /> : '—'}
          {nights !== null && (
            <span className="block text-xs text-muted-foreground">
              {t('nights', { count: nights })}
            </span>
          )}
        </dd>
        <dt className="text-muted-foreground">{t('col_amount')}</dt>
        <dd className="num">
          {props.money}
          {row.rooms && row.rooms > 1 && (
            <span className="block text-xs text-muted-foreground">
              {t('rooms', { count: row.rooms })}
            </span>
          )}
        </dd>
        <dt className="text-muted-foreground">{t('col_received')}</dt>
        <dd className="num">{props.received}</dd>
        {props.can.contact && (
          <>
            <dt className="text-muted-foreground">{t('contact')}</dt>
            <dd>
              {contact
                ? (
                    <span className="space-y-0.5">
                      {contact.email && <span className="block break-all">{contact.email}</span>}
                      {contact.phone && <span className="block num">{contact.phone}</span>}
                      {contact.country && (
                        <span className="block text-muted-foreground">
                          {contact.country}
                        </span>
                      )}
                      {contact.notes && (
                        <span className="block text-muted-foreground">
                          {contact.notes}
                        </span>
                      )}
                      {contact.card && (
                        <span className="block num text-muted-foreground">
                          {t('card', { type: contact.card.type ?? '—', last4: contact.card.last4 ?? '····' })}
                        </span>
                      )}
                      {!contact.email && !contact.phone && (
                        <span className="block text-muted-foreground">
                          {t('contact_none')}
                        </span>
                      )}
                    </span>
                  )
                : (
                    <Button
                      variant="link"
                      size="sm"
                      className="
                        h-auto p-0 underline decoration-border
                        underline-offset-4
                        hover:decoration-current
                      "
                      pending={busy === 'reveal'}
                      onClick={() => {
                        setBusy('reveal');
                        start(async () => {
                          const result = await props.actions.reveal({ ...props.property, input: { id: row.id }, idempotencyKey: crypto.randomUUID() });
                          setBusy(null);
                          if (result.ok) {
                            setContact(result.data as Contact);
                          } else {
                            setMessage(t('failed'));
                          }
                        });
                      }}
                    >
                      {t('contact_show')}
                    </Button>
                  )}
            </dd>
          </>
        )}
      </dl>

      <div className="flex-1 divide-y border-t">
        <section className="space-y-2 px-5 py-4">
          <h3 className="text-sm font-medium">{t('retry_title')}</h3>
          <p className="text-sm text-muted-foreground">{t('retry_body')}</p>
          <Button size="sm" variant="outline" pending={busy === 'retry'} disabled={pending} onClick={() => run('retry', props.actions.retry, {})}>{t('retry')}</Button>
        </section>

        <section className="space-y-3 px-5 py-4">
          <h3 className="text-sm font-medium">{t('book_as_title')}</h3>
          <p className="text-sm text-muted-foreground">{t('book_as_body')}</p>
          <div className="
            grid gap-3
            sm:grid-cols-2
          "
          >
            <Field id="r-type" label={t('room_type')}>
              <select id="r-type" className={selectClass} value={roomTypeId} onChange={e => setRoomTypeId(e.target.value)}>
                {types.map(type => <option key={type.id} value={type.id}>{`${type.code} · ${type.name}`}</option>)}
              </select>
            </Field>
            <Field id="r-plan" label={t('rate_plan')}>
              <select id="r-plan" className={selectClass} value={ratePlanId} onChange={e => setRatePlanId(e.target.value)}>
                {plans.map(plan => <option key={plan.id} value={plan.id}>{`${plan.code} · ${plan.name}`}</option>)}
              </select>
            </Field>
          </div>
          <Button size="sm" variant="outline" pending={busy === 'book_as'} disabled={pending || !roomTypeId || !ratePlanId} onClick={() => run('book_as', props.actions.bookAs, { roomTypeId, ratePlanId })}>{t('book_as')}</Button>
        </section>

        {props.can.overbook && (
          <section className="space-y-3 px-5 py-4">
            <h3 className="text-sm font-medium">{t('overbook_title')}</h3>
            <p className="text-sm text-muted-foreground">{t('overbook_body')}</p>
            <Field id="r-overbook" label={t('reason')} error={errors.overbook ? t('reason_required') : undefined} required>
              <textarea id="r-overbook" className={textareaClass} value={overbookReason} onChange={e => setOverbookReason(e.target.value)} {...describedBy('r-overbook', errors.overbook ? t('reason_required') : undefined)} />
            </Field>
            <Button size="sm" variant="outline" pending={busy === 'overbook'} disabled={pending} onClick={() => withReason('overbook', overbookReason, props.actions.overbook)}>{t('overbook')}</Button>
          </section>
        )}

        {props.can.decline && (
          <section className="space-y-3 px-5 py-4">
            <h3 className="text-sm font-medium">{t('decline_title')}</h3>
            <p className="text-sm text-muted-foreground">{t('decline_body', { ota: row.otaName ?? t('ota') })}</p>
            <Field id="r-decline" label={t('reason')} error={errors.decline ? t('reason_required') : undefined} required>
              <textarea id="r-decline" className={textareaClass} value={declineReason} onChange={e => setDeclineReason(e.target.value)} {...describedBy('r-decline', errors.decline ? t('reason_required') : undefined)} />
            </Field>
            <Button size="sm" variant="destructive" pending={busy === 'decline'} disabled={pending} onClick={() => withReason('decline', declineReason, props.actions.decline)}>{t('decline')}</Button>
          </section>
        )}
      </div>

      {message && (
        <p role="alert" className="border-t px-5 py-4 text-sm text-destructive">{message}</p>
      )}
    </div>
  );
}
