'use client';

import type { KitchenTicket } from '../queries';
import type { PropertyAction, PropertyRef } from './types';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { toDevanagariDigits } from '@/utils/nepali-date';

// The kitchen display (FR-20.5, Unit 5.6). A wall tablet in the kitchen: three lanes (new, preparing,
// ready), refreshed every 5 seconds. A new ticket chimes (once sound is turned on, as browsers require a
// tap first), is marked "New" and counted in the tab title until someone touches the screen.

export type KitchenActions = { start: PropertyAction; ready: PropertyAction; cancel: PropertyAction };
type Lane = KitchenTicket['status'];
const LANES: Lane[] = ['placed', 'preparing', 'ready'];
const REFRESH_MS = 5_000;

/** Two short rising tones: audible over a kitchen without being shrill. */
function chime(audio: AudioContext) {
  const at = audio.currentTime;
  for (const [offset, frequency] of [[0, 880], [0.18, 1320]] as const) {
    const tone = audio.createOscillator();
    const gain = audio.createGain();
    tone.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, at + offset);
    gain.gain.exponentialRampToValueAtTime(0.25, at + offset + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + offset + 0.25);
    tone.connect(gain).connect(audio.destination);
    tone.start(at + offset);
    tone.stop(at + offset + 0.3);
  }
}

export function KitchenBoard(props: {
  property: PropertyRef;
  board: { now: string; tickets: KitchenTicket[] };
  can: { prepare: boolean; cancel: boolean };
  actions: KitchenActions;
}) {
  const t = useTranslations('KitchenPage');
  const locale = useLocale();
  const router = useRouter();
  const digits = (n: number) => (locale === 'ne' ? toDevanagariDigits(String(n)) : String(n));
  const { tickets } = props.board;

  // New tickets since the page opened: marked until someone touches the board
  const [known, setKnown] = useState(() => new Set(tickets.map(ticket => ticket.id)));
  const [fresh, setFresh] = useState<string[]>([]);
  const arrivals = tickets.filter(ticket => !known.has(ticket.id)).map(ticket => ticket.id);
  if (arrivals.length > 0) {
    setKnown(new Set([...known, ...arrivals]));
    setFresh([...fresh, ...arrivals]);
  }

  const audioRef = useRef<AudioContext | null>(null);
  const [sound, setSound] = useState(false);
  const [tick, setTick] = useState(0);
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  useEffect(() => {
    const refresh = setInterval(() => router.refresh(), REFRESH_MS);
    const clock = setInterval(() => setTick(Date.now()), 10_000);
    return () => {
      clearInterval(refresh);
      clearInterval(clock);
    };
  }, [router]);

  useEffect(() => {
    if (fresh.length > 0 && sound && audioRef.current) {
      chime(audioRef.current);
    }
  }, [fresh.length, sound]);

  useEffect(() => {
    const base = document.title.replace(/^\(\d+\) /, '');
    document.title = fresh.length > 0 ? `(${fresh.length}) ${base}` : base;
  }, [fresh.length]);

  const acknowledge = () => {
    if (fresh.length > 0) {
      setFresh([]);
    }
  };

  const toggleSound = () => {
    audioRef.current ??= new AudioContext();
    void audioRef.current.resume();
    setSound(!sound);
  };

  // The server's clock, moved on between refreshes by the tablet's
  const now = Math.max(Date.parse(props.board.now), tick);

  const run = (ticket: KitchenTicket, act: PropertyAction, input: object, after?: () => void) => {
    setBusy(ticket.id);
    setError(null);
    startTransition(async () => {
      const result = await act({ ...props.property, idempotencyKey: crypto.randomUUID(), input: { orderId: ticket.id, ...input } });
      setBusy(null);
      if (result.ok) {
        after?.();
      } else {
        setError(result.error.code === 'CONFLICT' || result.error.code === 'NOT_FOUND'
          ? t('error_moved', { no: digits(ticket.kotNo) })
          : result.error.code === 'VALIDATION_ERROR' ? t('error_reason') : t('error_generic'));
      }
      router.refresh();
    });
  };
  const advance = (ticket: KitchenTicket) => {
    if (!props.can.prepare || busy) {
      return;
    }
    if (ticket.status === 'placed') {
      run(ticket, props.actions.start, {});
    } else if (ticket.status === 'preparing') {
      run(ticket, props.actions.ready, {});
    }
  };

  const byLane = (lane: Lane) => tickets.filter(ticket => ticket.status === lane);

  /** Arrow keys between tickets, Enter to move one on, C to cancel. Only when a ticket itself has focus. */
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const card = event.target as HTMLElement;
    if (!card.dataset.ticket) {
      return;
    }
    const lane = Number(card.dataset.lane);
    const index = Number(card.dataset.index);
    const focus = (toLane: number, toIndex: number) => {
      const count = byLane(LANES[toLane]!).length;
      if (count === 0) {
        return false;
      }
      event.currentTarget.querySelector<HTMLElement>(`[data-lane="${toLane}"][data-index="${Math.min(Math.max(toIndex, 0), count - 1)}"]`)?.focus();
      return true;
    };
    const ticket = tickets.find(row => row.id === card.dataset.ticket)!;
    switch (event.key) {
      case 'ArrowDown':
        focus(lane, index + 1);
        break;
      case 'ArrowUp':
        focus(lane, index - 1);
        break;
      case 'ArrowRight':
        for (let next = lane + 1; next < LANES.length && !focus(next, index); next++) {
          ;
        }
        break;
      case 'ArrowLeft':
        for (let next = lane - 1; next >= 0 && !focus(next, index); next--) {
          ;
        }
        break;
      case 'Enter':
        advance(ticket);
        break;
      case 'c':
      case 'C':
        if (props.can.cancel) {
          setCancelling(ticket.id);
        }
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  return (
    <div onPointerDown={acknowledge} onKeyDown={acknowledge}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="
          hidden text-sm text-muted-foreground
          lg:block
        "
        >
          {t('shortcuts')}
        </p>
        <Button type="button" variant="outline" size="sm" aria-pressed={sound} onClick={toggleSound}>
          {sound ? t('sound_on') : t('sound_off')}
        </Button>
      </div>
      <p
        role="alert"
        className={error
          ? 'mb-4 text-sm text-destructive'
          : `sr-only`}
      >
        {error}
      </p>

      <div
        className="
          grid gap-4
          lg:grid-cols-3
        "
        onKeyDown={onKeyDown}
      >
        {LANES.map((lane, laneIndex) => {
          const rows = byLane(lane);
          return (
            <section
              key={lane}
              aria-labelledby={`lane-${lane}`}
              className="min-w-0"
            >
              <h2
                id={`lane-${lane}`}
                className="mb-2 flex items-baseline gap-2 text-sm font-semibold"
              >
                {t(`lane_${lane}`)}
                <span className="num font-normal text-muted-foreground">{digits(rows.length)}</span>
              </h2>
              {rows.length === 0
                ? (
                    <p className="
                      rounded-md border border-dashed px-4 py-6 text-sm
                      text-muted-foreground
                    "
                    >
                      {t(`empty_${lane}`)}
                    </p>
                  )
                : (
                    <ul className="space-y-3">
                      {rows.map((ticket, index) => {
                        const elapsed = Math.max(0, Math.floor((now - Date.parse(ticket.placedAt)) / 60_000));
                        const late = ticket.status !== 'ready' && elapsed > Math.max(1, ticket.estimateMinutes);
                        const isNew = fresh.includes(ticket.id);
                        return (
                          <li key={ticket.id}>
                            <article
                              tabIndex={0}
                              data-ticket={ticket.id}
                              data-lane={laneIndex}
                              data-index={index}
                              aria-labelledby={`kot-${ticket.id}`}
                              className={cn(
                                `
                                  rounded-md border bg-card p-4 outline-none
                                  focus-visible:ring-2 focus-visible:ring-ring
                                `,
                                late && 'border-overdue',
                                isNew && 'ring-2 ring-primary',
                              )}
                            >
                              <header className="
                                flex items-start justify-between gap-3
                              "
                              >
                                <h3
                                  id={`kot-${ticket.id}`}
                                  className="text-lg/tight font-semibold"
                                >
                                  <span className="num">{t('kot', { no: digits(ticket.kotNo) })}</span>
                                  <span className="
                                    mx-2 font-normal text-muted-foreground
                                  "
                                  >
                                    ·
                                  </span>
                                  <span className="num">{t('room', { room: ticket.roomNumber })}</span>
                                </h3>
                                <p className={cn('shrink-0 text-right text-sm', late
                                  ? `font-semibold text-overdue`
                                  : `text-muted-foreground`)}
                                >
                                  <span className="num">{t('elapsed', { minutes: digits(elapsed) })}</span>
                                  {ticket.status !== 'ready' && (
                                    <span className="num">
                                      {` ${t('of_estimate', { minutes: digits(ticket.estimateMinutes) })}`}
                                    </span>
                                  )}
                                  {late && <span className="block text-xs">{t('late')}</span>}
                                </p>
                              </header>
                              <p className="
                                mt-0.5 flex flex-wrap items-center gap-2 text-sm
                                text-muted-foreground
                              "
                              >
                                <span>{ticket.guestName}</span>
                                {ticket.source === 'guest_qr' && (
                                  <span className="
                                    rounded-sm border px-1.5 text-xs
                                  "
                                  >
                                    {t('by_guest')}
                                  </span>
                                )}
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
                              <ul className="mt-3 space-y-1.5 border-t pt-3">
                                {ticket.items.map((line, lineIndex) => (
                                  // eslint-disable-next-line react/no-array-index-key -- lines are fixed snapshots with no id here
                                  <li key={lineIndex}>
                                    <p className="
                                      text-base
                                      lg:text-lg
                                    "
                                    >
                                      <span className="num font-semibold">{`${digits(line.quantity)} ×`}</span>
                                      {` ${line.name}`}
                                    </p>
                                    {line.note && (
                                      <p className="
                                        pl-6 text-sm font-medium
                                        lg:text-base
                                      "
                                      >
                                        {line.note}
                                      </p>
                                    )}
                                  </li>
                                ))}
                              </ul>
                              {ticket.note && (
                                <p className="mt-3 border-t pt-2 text-sm">
                                  {t('order_note', { note: ticket.note })}
                                </p>
                              )}
                              {cancelling === ticket.id
                                ? (
                                    <CancelForm
                                      ticket={ticket}
                                      busy={busy === ticket.id}
                                      digits={digits}
                                      onCancel={reason => run(ticket, props.actions.cancel, { reason }, () => setCancelling(null))}
                                      onKeep={() => setCancelling(null)}
                                    />
                                  )
                                : (
                                    <div className="
                                      mt-4 flex items-center justify-between
                                      gap-2
                                    "
                                    >
                                      {ticket.status === 'ready'
                                        ? (
                                            <span className="
                                              text-sm text-muted-foreground
                                            "
                                            >
                                              {t('waiting')}
                                            </span>
                                          )
                                        : props.can.prepare && (
                                          <Button type="button" disabled={busy === ticket.id} onClick={() => advance(ticket)}>
                                            {ticket.status === 'placed' ? t('start') : t('ready')}
                                          </Button>
                                        )}
                                      {props.can.cancel && (
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="sm"
                                          className="ml-auto"
                                          onClick={() => setCancelling(ticket.id)}
                                        >
                                          {t('cancel')}
                                          <span className="sr-only">{` ${t('kot', { no: digits(ticket.kotNo) })}`}</span>
                                        </Button>
                                      )}
                                    </div>
                                  )}
                            </article>
                          </li>
                        );
                      })}
                    </ul>
                  )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** The reason, then the cancel itself: a cancelled ticket can't be brought back. */
function CancelForm(props: { ticket: KitchenTicket; busy: boolean; digits: (n: number) => string; onCancel: (reason: string) => void; onKeep: () => void }) {
  const t = useTranslations('KitchenPage');
  const [reason, setReason] = useState('');
  const id = `reason-${props.ticket.id}`;
  return (
    <form
      className="mt-4 space-y-2 border-t pt-3"
      onSubmit={(event) => {
        event.preventDefault();
        props.onCancel(reason.trim());
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          props.onKeep();
        }
      }}
    >
      <label htmlFor={id} className="text-sm font-medium">{t('reason', { no: props.digits(props.ticket.kotNo) })}</label>
      <Input id={id} autoFocus maxLength={200} autoComplete="off" placeholder={t('reason_hint')} value={reason} onChange={event => setReason(event.target.value)} />
      <div className="flex gap-2">
        <Button type="submit" variant="destructive" size="sm" disabled={props.busy || reason.trim().length < 3}>{t('cancel_confirm')}</Button>
        <Button type="button" variant="ghost" size="sm" onClick={props.onKeep}>{t('keep')}</Button>
      </div>
    </form>
  );
}
