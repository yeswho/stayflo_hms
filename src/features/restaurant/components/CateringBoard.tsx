'use client';

import type { PropertyAction, PropertyRef } from './types';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { toDevanagariDigits } from '@/utils/nepali-date';
import { useLiveTickets } from './useLiveTickets';

// The kitchen's catering side (Unit 14.4, FR-27.4): the business date's meals of confirmed events, by
// serving time, in three lanes, each labelled as an event order. A meal moves pending → preparing → ready →
// served, the last with the plates served (they bill the event when it closes); nothing posts here. The
// meals come from the events feature; this board only knows their shape.

export type CateringMeal = {
  id: string;
  eventNo: number;
  eventName: string;
  venue: string | null;
  time: string;
  serveAt: string;
  name: string;
  plates: number;
  served: number | null;
  note: string | null;
  status: 'pending' | 'preparing' | 'ready' | 'served';
};
type Lane = Exclude<CateringMeal['status'], 'served'>;
const LANES: Lane[] = ['pending', 'preparing', 'ready'];
const NEXT = { pending: 'preparing', preparing: 'ready', ready: 'served' } as const;
const REFRESH_MS = 15_000;

export function CateringBoard(props: {
  property: PropertyRef;
  board: { now: string; meals: CateringMeal[] };
  canPrepare: boolean;
  move: PropertyAction;
}) {
  const t = useTranslations('KitchenPage');
  const locale = useLocale();
  const router = useRouter();
  const digits = (n: number | string) => (locale === 'ne' ? toDevanagariDigits(String(n)) : String(n));
  const { meals } = props.board;
  const waiting = meals.filter(m => m.status !== 'served');
  const served = meals.filter(m => m.status === 'served');
  const { fresh, tick, sound, acknowledge, toggleSound } = useLiveTickets(waiting.map(m => m.id), { refreshMs: REFRESH_MS });
  const [serving, setServing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const now = Math.max(Date.parse(props.board.now), tick);

  const label = (meal: CateringMeal) => t('event_order', { no: digits(meal.eventNo) });
  const run = (meal: CateringMeal, input: object) => {
    setBusy(meal.id);
    setError(null);
    startTransition(async () => {
      const result = await props.move({ ...props.property, idempotencyKey: crypto.randomUUID(), input: { id: meal.id, ...input } });
      setBusy(null);
      if (result.ok) {
        setServing(null);
      } else {
        setError(result.error.code === 'CONFLICT' || result.error.code === 'NOT_FOUND' ? t('error_meal_moved', { label: label(meal) }) : t('error_generic'));
      }
      router.refresh();
    });
  };
  const advance = (meal: CateringMeal) => {
    if (!props.canPrepare || busy || meal.status === 'served') {
      return;
    }
    if (meal.status === 'ready') {
      setServing(meal.id);
    } else {
      run(meal, { to: NEXT[meal.status] });
    }
  };

  return (
    <div onPointerDown={acknowledge} onKeyDown={acknowledge}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {served.length > 0 ? t('catering_served', { count: served.length, plates: digits(served.reduce((sum, m) => sum + (m.served ?? 0), 0)) }) : t('catering_hint')}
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

      <div className="
        grid gap-4
        lg:grid-cols-3
      "
      >
        {LANES.map((lane) => {
          const rows = waiting.filter(m => m.status === lane);
          return (
            <section
              key={lane}
              aria-labelledby={`meal-lane-${lane}`}
              className="min-w-0"
            >
              <h2
                id={`meal-lane-${lane}`}
                className="mb-2 flex items-baseline gap-2 text-sm font-semibold"
              >
                {t(`meal_lane_${lane}`)}
                <span className="num font-normal text-muted-foreground">{digits(rows.length)}</span>
              </h2>
              {rows.length === 0
                ? (
                    <p className="
                      rounded-md border border-dashed px-4 py-6 text-sm
                      text-muted-foreground
                    "
                    >
                      {t(`meal_empty_${lane}`)}
                    </p>
                  )
                : (
                    <ul className="space-y-3">
                      {rows.map((meal) => {
                        const due = meal.status !== 'ready' && now > Date.parse(meal.serveAt);
                        return (
                          <li key={meal.id}>
                            <article
                              tabIndex={0}
                              aria-labelledby={`meal-${meal.id}`}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter' && event.target === event.currentTarget) {
                                  event.preventDefault();
                                  advance(meal);
                                }
                              }}
                              className={cn(
                                `
                                  rounded-md border bg-card p-4 outline-none
                                  focus-visible:ring-2 focus-visible:ring-ring
                                `,
                                due && 'border-overdue',
                                fresh.includes(meal.id) && 'ring-2 ring-primary',
                              )}
                            >
                              <header className="
                                flex items-start justify-between gap-3
                              "
                              >
                                <h3
                                  id={`meal-${meal.id}`}
                                  className="text-lg/tight font-semibold"
                                >
                                  <span className="num">{label(meal)}</span>
                                  {meal.venue && (
                                    <>
                                      <span className="
                                        mx-2 font-normal text-muted-foreground
                                      "
                                      >
                                        ·
                                      </span>
                                      {meal.venue}
                                    </>
                                  )}
                                </h3>
                                <p className={cn('shrink-0 text-right text-sm', due
                                  ? 'font-semibold text-overdue'
                                  : 'text-muted-foreground')}
                                >
                                  <span className="num">{digits(meal.time)}</span>
                                  {due && <span className="block text-xs">{t('meal_due')}</span>}
                                </p>
                              </header>
                              <p className="
                                mt-0.5 text-sm text-muted-foreground
                              "
                              >
                                {meal.eventName}
                              </p>
                              <p className="
                                mt-3 border-t pt-3 text-base
                                lg:text-lg
                              "
                              >
                                <span className="num font-semibold">{t('plates', { count: meal.plates, n: digits(meal.plates) })}</span>
                                {` · ${meal.name}`}
                              </p>
                              {meal.note && (
                                <p className="
                                  mt-1 text-sm font-medium
                                  lg:text-base
                                "
                                >
                                  {meal.note}
                                </p>
                              )}
                              {serving === meal.id
                                ? (
                                    <ServeForm
                                      meal={meal}
                                      label={label(meal)}
                                      busy={busy === meal.id}
                                      onServe={plates => run(meal, { to: 'served', served: plates })}
                                      onKeep={() => setServing(null)}
                                    />
                                  )
                                : props.canPrepare && (
                                  <div className="mt-4">
                                    <Button type="button" pending={busy === meal.id} onClick={() => advance(meal)}>
                                      {t(`meal_to_${NEXT[meal.status as Lane]}`)}
                                      <span className="sr-only">{` ${label(meal)} ${meal.name}`}</span>
                                    </Button>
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

/** The plates actually served, starting from the planned ones: they bill the event when it closes. */
function ServeForm(props: { meal: CateringMeal; label: string; busy: boolean; onServe: (plates: number) => void; onKeep: () => void }) {
  const t = useTranslations('KitchenPage');
  const [plates, setPlates] = useState(String(props.meal.plates));
  const id = `served-${props.meal.id}`;
  const n = plates.trim() === '' ? Number.NaN : Number(plates);
  const valid = Number.isInteger(n) && n >= 0 && n <= 10_000;
  return (
    <form
      className="mt-4 space-y-2 border-t pt-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) {
          props.onServe(n);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          props.onKeep();
        }
      }}
    >
      <label htmlFor={id} className="text-sm font-medium">{t('served_plates', { label: props.label })}</label>
      <Input id={id} autoFocus className="w-32 text-right num" type="number" inputMode="numeric" min={0} max={10000} value={plates} onChange={event => setPlates(event.target.value)} aria-invalid={valid ? undefined : true} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" pending={props.busy} disabled={!valid}>{t('meal_to_served')}</Button>
        <Button type="button" variant="ghost" size="sm" onClick={props.onKeep}>{t('keep')}</Button>
      </div>
    </form>
  );
}
