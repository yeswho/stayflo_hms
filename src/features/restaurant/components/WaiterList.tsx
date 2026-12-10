'use client';

import type { KitchenTicket } from '../queries';
import type { PropertyAction, PropertyRef } from './types';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { toDevanagariDigits } from '@/utils/nepali-date';
import { useLiveTickets } from './useLiveTickets';

// The waiter's screen (FR-20.6, Unit 5.7): a phone in the pocket. Orders the kitchen marked ready, longest
// waiting first; a new one chimes. One tap hands it over and bills the stay's folio (FR-20.7).

const REFRESH_MS = 5_000;

export function WaiterList(props: {
  property: PropertyRef;
  board: { now: string; tickets: KitchenTicket[] };
  canDeliver: boolean;
  deliver: PropertyAction;
}) {
  const t = useTranslations('WaiterPage');
  const locale = useLocale();
  const router = useRouter();
  const digits = (n: number) => (locale === 'ne' ? toDevanagariDigits(String(n)) : String(n));
  const { tickets } = props.board;
  const live = useLiveTickets(tickets.map(ticket => ticket.id), { refreshMs: REFRESH_MS });
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const now = Math.max(Date.parse(props.board.now), live.tick);

  const deliver = (ticket: KitchenTicket) => {
    setBusy(ticket.id);
    setNotice(null);
    setError(null);
    startTransition(async () => {
      const result = await props.deliver({ ...props.property, idempotencyKey: crypto.randomUUID(), input: { orderId: ticket.id } });
      setBusy(null);
      const kot = digits(ticket.kotNo);
      if (result.ok) {
        setNotice(t('notice_delivered', { kot, room: ticket.roomNumber }));
      } else {
        const { code, fieldErrors } = result.error;
        setError(fieldErrors?.businessDate?.[0] === 'auditing'
          ? t('error_auditing')
          : fieldErrors?.status?.[0] === 'delivered'
            ? t('error_delivered', { kot })
            : code === 'CONFLICT' || code === 'NOT_FOUND' ? t('error_moved', { kot }) : t('error_generic'));
      }
      router.refresh();
    });
  };

  return (
    <div className="mx-auto max-w-xl" onPointerDown={live.acknowledge} onKeyDown={live.acknowledge}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="flex items-baseline gap-2 text-sm font-semibold">
          {t('ready_title')}
          <span className="num font-normal text-muted-foreground">{digits(tickets.length)}</span>
        </h2>
        <Button type="button" variant="outline" size="sm" aria-pressed={live.sound} onClick={live.toggleSound}>
          {live.sound ? t('sound_on') : t('sound_off')}
        </Button>
      </div>
      {props.canDeliver && tickets.length > 0 && (
        <p className="-mt-2 mb-4 text-xs text-muted-foreground">
          {t('billing_note')}
        </p>
      )}
      <p
        role="status"
        className={notice
          ? `mb-4 rounded-md border bg-card px-4 py-3 text-sm`
          : `sr-only`}
      >
        {notice}
      </p>
      <p
        role="alert"
        className={error
          ? 'mb-4 text-sm text-destructive'
          : `sr-only`}
      >
        {error}
      </p>

      {tickets.length === 0
        ? (
            <p className="
              rounded-md border border-dashed px-4 py-8 text-sm
              text-muted-foreground
            "
            >
              {t('empty')}
            </p>
          )
        : (
            <ul className="space-y-3">
              {tickets.map((ticket) => {
                const waited = Math.max(0, Math.floor((now - Date.parse(ticket.readyAt ?? ticket.placedAt)) / 60_000));
                const isNew = live.fresh.includes(ticket.id);
                return (
                  <li key={ticket.id}>
                    <article
                      aria-labelledby={`room-${ticket.id}`}
                      className={cn(`rounded-md border bg-card p-4`, isNew && `
                        ring-2 ring-primary
                      `)}
                    >
                      <header className="flex items-start justify-between gap-3">
                        <div>
                          <h3
                            id={`room-${ticket.id}`}
                            className="num text-2xl/tight font-semibold"
                          >
                            {t('room', { room: ticket.roomNumber })}
                          </h3>
                          <p className="
                            mt-0.5 flex flex-wrap items-center gap-2 text-sm
                            text-muted-foreground
                          "
                          >
                            <span className="num">{t('kot', { no: digits(ticket.kotNo) })}</span>
                            <span>{ticket.guestName}</span>
                            {isNew && (
                              <span className="
                                rounded-sm bg-primary px-1.5 text-xs
                                text-primary-foreground
                              "
                              >
                                {t('new')}
                              </span>
                            )}
                          </p>
                        </div>
                        <p className="
                          shrink-0 text-right text-sm text-muted-foreground
                        "
                        >
                          <span className="num">{t('waited', { minutes: digits(waited) })}</span>
                        </p>
                      </header>
                      <ul className="mt-3 space-y-1 border-t pt-3">
                        {ticket.items.map((line, index) => (
                          // eslint-disable-next-line react/no-array-index-key -- lines are fixed snapshots with no id here
                          <li key={index} className="text-base">
                            <span className="num font-semibold">{`${digits(line.quantity)} ×`}</span>
                            {` ${line.name}`}
                          </li>
                        ))}
                      </ul>
                      {ticket.note && <p className="mt-3 border-t pt-2 text-sm">{t('order_note', { note: ticket.note })}</p>}
                      {props.canDeliver && (
                        <Button type="button" size="lg" className="mt-4 w-full" disabled={busy === ticket.id} onClick={() => deliver(ticket)}>
                          {busy === ticket.id ? t('delivering') : t('deliver', { room: ticket.roomNumber })}
                        </Button>
                      )}
                    </article>
                  </li>
                );
              })}
            </ul>
          )}
    </div>
  );
}
