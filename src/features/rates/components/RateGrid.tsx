'use client';

import type { RateCell, RateGridData } from './types';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { cn } from '@/utils/Helpers';
import { bpsToPercent } from '@/utils/money';
import { formatAd, toDevanagariDigits } from '@/utils/nepali-date';
import { gridAmount } from './gridHelpers';

const dayOfWeek = (night: string) => new Date(`${night}T00:00:00Z`).getUTCDay();

/** Arrow keys move between price cells, like a spreadsheet. */
function moveFocus(event: React.KeyboardEvent<HTMLTableElement>) {
  const target = event.target as HTMLElement;
  const delta = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] }[event.key];
  if (!delta || target.tagName !== 'BUTTON' || target.dataset.row === undefined) {
    return;
  }
  const row = Number.parseInt(target.dataset.row, 10) + delta[0]!;
  const col = Number.parseInt(target.dataset.col!, 10) + delta[1]!;
  const next = event.currentTarget.querySelector<HTMLElement>(`button[data-row="${row}"][data-col="${col}"]`);
  if (next) {
    event.preventDefault();
    next.focus();
  }
}

type SaveResult = { ok: true; price: string } | { ok: false; message: string };

/** One price: a button that turns into an input. Enter or leaving the cell saves; Escape cancels. */
function PriceCell(props: {
  row: number;
  col: number;
  shown: string | null;
  /** What the input starts with: the price staff set, which rules adjust (Unit 12.3) */
  editable: string | null;
  label: string;
  stopSell: boolean;
  marks: string[];
  onSave?: (typed: string) => Promise<SaveResult>;
}) {
  const t = useTranslations('RateGridPage');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [returnFocus, setReturnFocus] = useState(false);
  // Guards a second commit from the blur that follows Enter
  const committingRef = useRef(false);

  const finish = () => {
    setEditing(false);
    setError(null);
    setReturnFocus(true);
  };
  const commit = async (typed: string) => {
    if (committingRef.current || !props.onSave) {
      return;
    }
    if (typed.trim() === '' || typed.trim() === props.editable) {
      finish();
      return;
    }
    committingRef.current = true;
    setSaving(true);
    const result = await props.onSave(typed);
    setSaving(false);
    committingRef.current = false;
    if (result.ok) {
      finish();
    } else {
      setError(result.message);
    }
  };

  const face = (
    <>
      <span className={cn('block', props.shown === null && `
        text-muted-foreground
      `)}
      >
        {props.shown ?? '–'}
      </span>
      {props.marks.length > 0 && (
        <span className={cn(`block text-xs/4 text-muted-foreground`, props.stopSell && `
          text-destructive
        `)}
        >
          {props.marks.join(' · ')}
        </span>
      )}
    </>
  );

  return (
    <td className={cn('p-0 text-right align-top num whitespace-nowrap', props.stopSell && `
      text-destructive
    `)}
    >
      {!props.onSave && (
        <div className="p-2">
          <span aria-hidden>{face}</span>
          <span className="sr-only">{props.label}</span>
        </div>
      )}
      {props.onSave && !editing && (
        <button
          type="button"
          data-row={props.row}
          data-col={props.col}
          // Returning from the input puts focus back on the cell for the next keystroke
          autoFocus={returnFocus}
          aria-label={props.label}
          className="
            block w-full min-w-16 p-2 text-right outline-none
            hover:bg-accent
            focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring
            focus-visible:ring-inset
          "
          onClick={() => setEditing(true)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === 'F2') {
              event.preventDefault();
              setEditing(true);
            }
          }}
        >
          <span aria-hidden>{face}</span>
        </button>
      )}
      {props.onSave && editing && (
        <div className="p-1">
          <input
            autoFocus
            aria-label={props.label}
            aria-invalid={error ? true : undefined}
            title={error ?? undefined}
            inputMode="decimal"
            disabled={saving}
            defaultValue={props.editable?.replaceAll(',', '') ?? ''}
            onFocus={event => event.currentTarget.select()}
            className="
              h-8 w-20 rounded-sm border border-ring bg-card px-1.5 text-right
              num outline-none
              disabled:opacity-60
              aria-invalid:border-destructive
            "
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                void commit(event.currentTarget.value);
              }
              if (event.key === 'Escape') {
                event.preventDefault();
                finish();
              }
            }}
            onBlur={event => void commit(event.currentTarget.value)}
          />
          {error && (
            <span
              role="alert"
              className="
                mt-1 block w-36 text-left text-xs whitespace-normal
                text-destructive
              "
            >
              <span className="sr-only">{`${t('cell_error')} `}</span>
              {error}
            </span>
          )}
        </div>
      )}
    </td>
  );
}

/** Room types down, nights across; each cell the plan's price and any restrictions (FR-4.2, FR-4.3). */
export function RateGrid(props: {
  grid: RateGridData;
  businessDate: string;
  /** Saves one cell of a base plan; absent for derived plans and read-only users. */
  onSavePrice?: (roomTypeId: string, night: string, typed: string) => Promise<SaveResult>;
  /** Prices saved in this session, shown until the server data catches up. */
  saved: Record<string, string>;
}) {
  const t = useTranslations('RateGridPage');
  const tDates = useTranslations('Dates');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const digits = (text: string) => (locale === 'ne' ? toDevanagariDigits(text) : text);
  const weekdays = [tDates('weekday_sun'), tDates('weekday_mon'), tDates('weekday_tue'), tDates('weekday_wed'), tDates('weekday_thu'), tDates('weekday_fri'), tDates('weekday_sat')];
  const { grid } = props;

  const marks = (r: RateCell['restrictions']) => (r
    ? [
        ...(r.stopSell ? [t('mark_stop_sell')] : []),
        ...(r.minLos !== null ? [t('mark_min', { count: r.minLos })] : []),
        ...(r.maxLos !== null ? [t('mark_max', { count: r.maxLos })] : []),
        ...(r.cta ? [t('mark_cta')] : []),
        ...(r.ctd ? [t('mark_ctd')] : []),
      ]
    : []);
  // Dynamic pricing (Unit 12.3): the rules' adjustment, or a lock that keeps them off
  const signed = (bps: number) => `${bps > 0 ? '+' : '−'}${bpsToPercent(Math.abs(bps))} %`;
  const pricing = (cell: RateCell) => (cell.locked ? [t('mark_locked')] : cell.ruleBps !== 0 ? [signed(cell.ruleBps)] : []);
  const describe = (r: RateCell['restrictions']) => (r
    ? [
        r.stopSell && t('detail_stop_sell'),
        r.minLos !== null && t('detail_min', { count: r.minLos }),
        r.maxLos !== null && t('detail_max', { count: r.maxLos }),
        r.cta && t('detail_cta'),
        r.ctd && t('detail_ctd'),
      ].filter(Boolean).join(' ')
    : '');

  return (
    <div className="overflow-x-auto rounded-md border bg-card">
      <table className="w-full text-sm" onKeyDown={moveFocus}>
        <caption className="sr-only">{t('grid_caption', { plan: grid.plan?.code ?? '' })}</caption>
        <thead className="border-b bg-muted/40">
          <tr>
            <th
              scope="col"
              className="
                sticky left-0 z-10 bg-card px-3 py-2 text-left text-xs
                font-medium text-muted-foreground
              "
            >
              {t('column_room_type')}
            </th>
            {grid.nights.map((night) => {
              const isToday = night === props.businessDate;
              return (
                <th
                  key={night}
                  scope="col"
                  className={cn(`min-w-16 p-2 text-right text-xs font-medium`, isToday
                    ? `text-foreground`
                    : `text-muted-foreground`)}
                >
                  <time dateTime={night} className="block">{weekdays[dayOfWeek(night)]}</time>
                  <span className={cn('block num text-sm', isToday && `
                    font-semibold underline underline-offset-4
                  `)}
                  >
                    {digits(String(Number.parseInt(night.slice(8), 10)))}
                  </span>
                  {isToday && <span className="sr-only">{t('today')}</span>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {grid.types.map((type, row) => (
            <tr
              key={type.id}
              className="
                border-b
                last:border-0
              "
            >
              <th
                scope="row"
                className="
                  sticky left-0 z-10 bg-card px-3 py-2 text-left align-top
                  font-normal whitespace-nowrap
                "
              >
                <span className="num font-medium">{type.code}</span>
                <span className="
                  ml-2 text-muted-foreground
                  max-sm:hidden
                "
                >
                  {type.name}
                </span>
              </th>
              {grid.nights.map((night, col) => {
                const cell = type.nights[night]!;
                const price = props.saved[`${grid.plan?.id}|${type.id}|${night}`] ?? cell.price;
                const shown = price === null ? null : gridAmount(price, grid.currency, locale);
                const base = cell.base === null ? shown : gridAmount(cell.base, grid.currency, locale);
                const when = `${type.code}, ${weekdays[dayOfWeek(night)]} ${formatAd(night, locale)}`;
                const label = [
                  `${when}: ${price === null ? t('no_price') : `${grid.currency} ${shown}`}.`,
                  cell.ruleBps !== 0 && cell.base !== null && t('detail_rule', { adjustment: signed(cell.ruleBps), base: `${grid.currency} ${base}` }),
                  cell.locked && t('detail_locked'),
                  describe(cell.restrictions),
                ].filter(Boolean).join(' ');
                return (
                  <PriceCell
                    key={night}
                    row={row}
                    col={col}
                    shown={shown}
                    editable={base}
                    label={label}
                    stopSell={cell.restrictions?.stopSell ?? false}
                    marks={[...pricing(cell), ...marks(cell.restrictions)]}
                    onSave={props.onSavePrice && (typed => props.onSavePrice!(type.id, night, typed))}
                  />
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
