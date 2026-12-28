'use client';

import type { TapeBar, TapeChart as TapeChartData, TapeRoom, TapeSource, TapeStay } from '../tape';
import type { Requote } from './TapeRequote';
import type { ModificationPreview, PropertyAction, PropertyRef } from './types';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, useTransition } from 'react';
import { DualDate } from '@/components/DualDate';
import { Button } from '@/components/ui/button';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { cn } from '@/utils/Helpers';
import { formatAd, toDevanagariDigits } from '@/utils/nepali-date';
import { applyMove, applyResize, barSpan, column, conflictIn, inSource, MAX_STAY_NIGHTS, moveStart } from '../tape';
import { TapeRequote } from './TapeRequote';
import { useTapeWords } from './tapeWords';

type Row = {
  key: string;
  typeId: string;
  /** The room, or null for the type's no-room lane. */
  roomId: string | null;
  number: string | null;
  label: React.ReactNode;
  aria: string;
  bars: TapeBar[];
  outOfService?: TapeRoom['outOfService'];
};
type Change
  = | { kind: 'move'; reservationId: string; from: string; roomId: string | null }
    | { kind: 'resize'; reservationId: string; arrival: string; departure: string };
/** A drop target under the pointer, and whether the stay can go there. */
type Verdict = 'ok' | 'taken' | 'other_type' | 'same';
type Drag
  = | { barId: string; mode: 'move'; targetKey: string | null; verdict: Verdict | null }
    | { barId: string; mode: 'start' | 'end'; arrival: string; departure: string };

const dayOfWeek = (night: string) => new Date(`${night}T00:00:00Z`).getUTCDay();
/** Narrowest night column per window, in rem: wide enough for a name over a week, a code over a month. */
const DAY_REM: Record<number, number> = { 7: 7, 14: 4, 31: 2.75 };
/** Nights a bar must span before its confirmation number shows beside the guest's name. */
const CODE_NIGHTS: Record<number, number> = { 7: 2, 14: 3.5 };
/** Pointer travel before a press becomes a drag, so a click still opens the details. */
const DRAG_THRESHOLD_PX = 5;
/** How near the chart's edges a held bar scrolls it (the top band clears the sticky night header). */
const SCROLL_EDGE_PX = { top: 72, bottom: 40 };
/** Scroll per frame at the very edge. */
const SCROLL_MAX_PX = 14;

export type TapeTools = {
  can: { assign: boolean; modify: boolean; block: boolean };
  assign: PropertyAction;
  unassign: PropertyAction;
  autoAssign: PropertyAction;
  modify: PropertyAction;
  preview: (propertySlug: string, input: unknown) => Promise<ModificationPreview | null>;
};

/**
 * The tape chart (FR-7.1–7.3, Units 2.5–2.6): rooms by type down, nights across, each stay a bar from
 * arrival afternoon to departure morning. Arrow keys move between bars like cells in a spreadsheet and
 * Enter opens a bar's details. With `room.assign`, a bar dragged to another room of its type (or to the
 * type's No room lane) moves the stay from its first night still to come; Alt+Up and Alt+Down do the
 * same from the keyboard. With `reservation.modify`, dragging a bar's end (Alt+Left/Right, with Shift for
 * the arrival) changes the stay's dates after a re-quote. Every change shows at once and goes back if the
 * server refuses it. Rows off screen skip rendering (`content-visibility`), which keeps 200 rooms × 31
 * nights light without unmounting anything a keyboard user might be on.
 */
export function TapeChart(props: { chart: TapeChartData; property: PropertyRef; calendar: FiscalCalendar; currency: string; tools: TapeTools; source?: TapeSource | null }) {
  const t = useTranslations('TapeChart');
  const words = useTapeWords();
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const digits = (text: string) => (locale === 'ne' ? toDevanagariDigits(text) : text);
  const tDates = useTranslations('Dates');
  const weekdays = [tDates('weekday_sun'), tDates('weekday_mon'), tDates('weekday_tue'), tDates('weekday_wed'), tDates('weekday_thu'), tDates('weekday_fri'), tDates('weekday_sat')];
  const { can } = props.tools;
  const [activeId, setActiveId] = useState<string | null>(null);
  const [open, setOpen] = useState<TapeBar | null>(null);
  const anchorRef = useRef<HTMLButtonElement | null>(null);
  // A change shown before the server confirms it; it lapses when fresh data arrives (a new `chart`)
  const [pending, setPending] = useState<{ base: TapeChartData; change: Change } | null>(null);
  // eslint-disable-next-line react/use-state -- the plain setter is wrapped by setDrag below
  const [drag, setDragState] = useState<Drag | null>(null);
  // The latest drag, for pointer handlers that may run before React re-renders with it
  const dragStateRef = useRef<Drag | null>(null);
  const setDrag = (next: Drag | null) => {
    dragStateRef.current = next;
    setDragState(next);
  };
  const dragRef = useRef<{
    pointerId: number;
    x0: number;
    y0: number;
    /** Where the pointer is now, and the chart's scroll when the drag began (it scrolls near its edges). */
    x: number;
    y: number;
    scroll0: number;
    frame: number;
    started: boolean;
    bar: TapeBar;
    row: Row;
    mode: Drag['mode'];
    nightPx: number;
    el: HTMLElement;
  } | null>(null);
  const regionRef = useRef<HTMLDivElement>(null);
  const suppressClickRef = useRef(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [requote, setRequote] = useState<(Requote & { key: string }) | null>(null);
  // After a keyboard move, focus follows the stay to its new row
  const followRef = useRef<{ reservationId: string; from: string } | null>(null);
  const [saving, startSaving] = useTransition();

  const shown = pending && pending.base === props.chart
    ? (pending.change.kind === 'move' ? applyMove(props.chart, pending.change) : applyResize(props.chart, pending.change))
    : props.chart;
  const chart = drag && drag.mode !== 'move'
    ? applyResize(shown, { reservationId: findBar(shown, drag.barId)?.stay?.reservationId ?? '', arrival: drag.arrival, departure: drag.departure })
    : shown;
  const days = chart.days.length;

  const rows: (Row | { key: string; type: TapeChartData['types'][number] })[] = chart.types.flatMap(type => [
    { key: `type:${type.id}`, type },
    ...type.unassigned.map((lane, i): Row => ({
      key: `unassigned:${type.id}:${i}`,
      typeId: type.id,
      roomId: null,
      number: null,
      label: i === 0 ? <span className="text-muted-foreground">{t('unassigned')}</span> : null,
      aria: t('unassigned_lane', { type: type.code }),
      bars: lane,
    })),
    ...type.rooms.map((room): Row => ({
      key: room.id,
      typeId: type.id,
      roomId: room.id,
      number: room.number,
      label: (
        <>
          <span className="num font-medium">{room.number}</span>
          <span className={cn('text-xs', room.hkStatus === 'dirty'
            ? `font-medium`
            : `text-muted-foreground`)}
          >
            {words.hk[room.hkStatus]}
          </span>
        </>
      ),
      aria: t('room_row', { room: room.number, hk: words.hk[room.hkStatus] }),
      bars: room.bars,
      outOfService: room.outOfService,
    })),
  ]);
  const roomRows = rows.filter((r): r is Row => 'bars' in r);
  const unassignedIds = new Set(roomRows.filter(r => r.roomId === null).flatMap(r => r.bars.map(b => b.id)));
  const barRows = roomRows.filter(r => r.bars.length > 0);
  const firstBar = barRows[0]?.bars[0]?.id ?? null;
  const current = activeId && barRows.some(r => r.bars.some(b => b.id === activeId)) ? activeId : firstBar;

  useEffect(() => {
    const f = followRef.current;
    if (!f) {
      return;
    }
    const night = f.from > chart.start ? f.from : chart.start;
    const bar = barRows.flatMap(x => x.bars).find(b => b.stay?.reservationId === f.reservationId && b.start <= night && b.end > night);
    document.getElementById(`tape-bar-${bar?.id}`)?.focus();
    // Keep following until the server's own bar replaces the one shown ahead of it
    if (bar && !bar.id.startsWith('pending:')) {
      followRef.current = null;
    }
  });

  const focusBar = (bar: TapeBar | undefined) => {
    if (bar) {
      setActiveId(bar.id);
      document.getElementById(`tape-bar-${bar.id}`)?.focus();
    }
  };

  // --- Changes -------------------------------------------------------------------------------------

  /** Whether `bar` (on `row`) can be dropped on `target`, and why not. */
  const verdict = (bar: TapeBar, row: Row, target: Row): Verdict => {
    const stay = bar.stay!;
    if (target.typeId !== stay.roomTypeId) {
      return 'other_type';
    }
    if (target.roomId === row.roomId) {
      return 'same';
    }
    const from = moveStart(bar, chart.businessDate)!;
    return target.roomId && conflictIn(target.bars, stay.reservationId, { start: from, end: stay.departure }) ? 'taken' : 'ok';
  };
  const refused = (stay: TapeStay, v: Verdict, target: Row) => {
    if (v === 'other_type') {
      return t('error_other_type', { number: stay.confirmationNo });
    }
    const holder = conflictIn(target.bars, stay.reservationId, { start: moveStart(findBar(chart, stay.reservationId, true)!, chart.businessDate)!, end: stay.departure });
    return t('error_taken', { room: target.number ?? '', holders: holder?.stay?.confirmationNo ?? t('out_of_order'), number: stay.confirmationNo });
  };
  const move = (bar: TapeBar, row: Row, target: Row) => {
    const stay = bar.stay!;
    const v = verdict(bar, row, target);
    if (v === 'same') {
      return;
    }
    if (v !== 'ok') {
      setNotice({ text: refused(stay, v, target), error: true });
      return;
    }
    const from = moveStart(bar, chart.businessDate)!;
    setNotice(null);
    setPending({ base: props.chart, change: { kind: 'move', reservationId: stay.reservationId, from, roomId: target.roomId } });
    startSaving(async () => {
      const call = { ...props.property, input: target.roomId ? { reservationId: stay.reservationId, roomId: target.roomId, from } : { reservationId: stay.reservationId, from }, idempotencyKey: crypto.randomUUID() };
      const result = await (target.roomId ? props.tools.assign(call) : props.tools.unassign(call));
      if (result.ok) {
        const outOfService = (result.data as { outOfService?: boolean } | undefined)?.outOfService;
        setNotice({
          text: target.roomId
            ? (outOfService ? t('moved_out_of_service', { number: stay.confirmationNo, room: target.number! }) : t('moved', { number: stay.confirmationNo, room: target.number! }))
            : t('moved_none', { number: stay.confirmationNo, date: formatAd(from, locale) }),
          error: false,
        });
        router.refresh();
      } else {
        setPending(null);
        const holders = result.error.fieldErrors?.holders?.join(', ');
        setNotice({
          text: result.error.code === 'ROOM_CONFLICT'
            ? t('error_taken', { room: target.number ?? '', holders: holders ?? '', number: stay.confirmationNo })
            : result.error.code === 'FORBIDDEN' ? t('error_forbidden') : t('error_generic', { number: stay.confirmationNo }),
          error: true,
        });
      }
    });
  };
  /** The dates a stay may take: arrival from the business date, at least a night, at most 30. */
  const dates = (stay: TapeStay, arrival: string, departure: string) => {
    const a = arrival < chart.businessDate ? chart.businessDate : arrival;
    const d = departure <= a ? addDays(a, 1) : daysBetween(a, departure) > MAX_STAY_NIGHTS ? addDays(a, MAX_STAY_NIGHTS) : departure;
    return a === stay.arrival && d === stay.departure ? null : { arrival: a, departure: d };
  };
  const askRequote = (stay: TapeStay, next: { arrival: string; departure: string } | null) => {
    if (!next) {
      return;
    }
    setNotice(null);
    setPending({ base: props.chart, change: { kind: 'resize', reservationId: stay.reservationId, ...next } });
    setRequote({ stay, ...next, key: crypto.randomUUID() });
  };
  const resizable = (bar: TapeBar, edge: 'start' | 'end') => can.modify && bar.kind === 'stay' && bar.stay?.status === 'confirmed'
    && (edge === 'start' ? !bar.continuesBefore && bar.start === bar.stay.arrival : !bar.continuesAfter && bar.end === bar.stay.departure);
  const movable = (bar: TapeBar) => can.assign && moveStart(bar, chart.businessDate) !== null;

  // --- Pointer -------------------------------------------------------------------------------------

  const targetAt = (x: number, y: number) => {
    const el = document.elementsFromPoint(x, y).find(e => e instanceof HTMLElement && e.dataset.rowKey);
    return el ? roomRows.find(r => r.key === (el as HTMLElement).dataset.rowKey) ?? null : null;
  };
  const endDrag = () => {
    const d = dragRef.current;
    if (d) {
      d.el.style.transform = '';
      cancelAnimationFrame(d.frame);
    }
    dragRef.current = null;
    setDrag(null);
    globalThis.removeEventListener('keydown', cancelOnEscape);
  };
  function cancelOnEscape(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      event.preventDefault();
      suppressClickRef.current = true;
      endDrag();
    }
  }
  const onPointerDown = (event: React.PointerEvent<HTMLButtonElement>, bar: TapeBar, row: Row) => {
    const edge = (event.target as HTMLElement).dataset.edge as 'start' | 'end' | undefined;
    const mode = edge ?? 'move';
    if (event.button !== 0 || (mode === 'move' ? !movable(bar) : !resizable(bar, mode))) {
      return;
    }
    const track = event.currentTarget.parentElement!;
    dragRef.current = {
      pointerId: event.pointerId,
      x0: event.clientX,
      y0: event.clientY,
      x: event.clientX,
      y: event.clientY,
      scroll0: regionRef.current?.scrollTop ?? 0,
      frame: 0,
      started: false,
      bar,
      row,
      mode,
      nightPx: track.getBoundingClientRect().width / days,
      el: event.currentTarget,
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // A pointer the browser no longer tracks; the drag still works while it stays over the bar
    }
  };
  /** Keeps a moving bar under the pointer and works out the row it would drop on. */
  const followPointer = (d: NonNullable<typeof dragRef.current>) => {
    // Rooms change, nights don't: the bar follows the pointer up and down only
    d.el.style.transform = `translateY(${d.y - d.y0 + (regionRef.current?.scrollTop ?? 0) - d.scroll0}px)`;
    const target = targetAt(d.x, d.y);
    const v = target ? verdict(d.bar, d.row, target) : null;
    const last = dragStateRef.current;
    if (!last || last.mode !== 'move' || last.targetKey !== (target?.key ?? null) || last.verdict !== v) {
      setDrag({ barId: d.bar.id, mode: 'move', targetKey: target?.key ?? null, verdict: v });
    }
  };
  /** While a bar is held near the chart's top or bottom edge, scroll toward it, faster the closer it is. */
  function autoScroll() {
    const d = dragRef.current;
    const region = regionRef.current;
    if (!d?.started || !region) {
      return;
    }
    const box = region.getBoundingClientRect();
    const top = box.top + SCROLL_EDGE_PX.top - d.y;
    const bottom = d.y - (box.bottom - SCROLL_EDGE_PX.bottom);
    const speed = top > 0 ? -Math.min(top, SCROLL_EDGE_PX.top) : bottom > 0 ? Math.min(bottom, SCROLL_EDGE_PX.bottom) : 0;
    if (speed !== 0) {
      region.scrollTop += Math.round((speed / 40) * SCROLL_MAX_PX);
      followPointer(d);
    }
    d.frame = requestAnimationFrame(autoScroll);
  }
  const onPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - d.x0;
    const dy = event.clientY - d.y0;
    if (!d.started) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) {
        return;
      }
      d.started = true;
      setOpen(null);
      globalThis.addEventListener('keydown', cancelOnEscape);
      if (d.mode === 'move') {
        d.frame = requestAnimationFrame(autoScroll);
      }
    }
    d.x = event.clientX;
    d.y = event.clientY;
    const stay = d.bar.stay!;
    if (d.mode === 'move') {
      followPointer(d);
      return;
    }
    const nights = Math.round(dx / d.nightPx);
    const next = dates(stay, d.mode === 'start' ? addDays(stay.arrival, nights) : stay.arrival, d.mode === 'end' ? addDays(stay.departure, nights) : stay.departure)
      ?? { arrival: stay.arrival, departure: stay.departure };
    const last = dragStateRef.current;
    if (!last || last.mode === 'move' || last.arrival !== next.arrival || last.departure !== next.departure) {
      setDrag({ barId: d.bar.id, mode: d.mode, ...next });
    }
  };
  const onPointerUp = (event: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== event.pointerId) {
      return;
    }
    const finished = dragStateRef.current;
    if (d.started) {
      suppressClickRef.current = true;
    }
    endDrag();
    if (!d.started || !finished) {
      return;
    }
    if (finished.mode === 'move') {
      const target = targetAt(event.clientX, event.clientY);
      if (target) {
        move(d.bar, d.row, target);
      }
    } else {
      askRequote(d.bar.stay!, dates(d.bar.stay!, finished.arrival, finished.departure));
    }
  };

  // --- Keyboard ------------------------------------------------------------------------------------

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (dragRef.current?.started) {
      return;
    }
    const r = barRows.findIndex(row => row.bars.some(b => b.id === current));
    if (r < 0) {
      return;
    }
    const row = barRows[r]!;
    const i = row.bars.findIndex(b => b.id === current);
    const bar = row.bars[i]!;
    if (event.altKey && bar.stay) {
      const stay = bar.stay;
      if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && movable(bar)) {
        event.preventDefault();
        // The type's rooms in order, with its No room lane first
        const lane: Row = roomRows.find(x => x.typeId === stay.roomTypeId && x.roomId === null) ?? { key: `unassigned:${stay.roomTypeId}:0`, typeId: stay.roomTypeId, roomId: null, number: null, label: null, aria: '', bars: [] };
        const targets = [lane, ...roomRows.filter(x => x.typeId === stay.roomTypeId && x.roomId !== null)];
        const at = targets.findIndex(x => x.roomId === row.roomId);
        const target = targets[at + (event.key === 'ArrowDown' ? 1 : -1)];
        if (target) {
          followRef.current = { reservationId: stay.reservationId, from: moveStart(bar, chart.businessDate)! };
          move(bar, row, target);
        }
        return;
      }
      if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && resizable(bar, event.shiftKey ? 'start' : 'end')) {
        event.preventDefault();
        const step = event.key === 'ArrowRight' ? 1 : -1;
        askRequote(stay, dates(stay, event.shiftKey ? addDays(stay.arrival, step) : stay.arrival, event.shiftKey ? stay.departure : addDays(stay.departure, step)));
        return;
      }
    }
    const nearest = (other: Row | undefined) => other?.bars.reduce((best, b) =>
      Math.abs(daysBetween(bar.start, b.start)) < Math.abs(daysBetween(bar.start, best.start)) ? b : best);
    const moves: Record<string, () => TapeBar | undefined> = {
      ArrowRight: () => row.bars[i + 1],
      ArrowLeft: () => row.bars[i - 1],
      ArrowDown: () => nearest(barRows[r + 1]),
      ArrowUp: () => nearest(barRows[r - 1]),
      Home: () => (event.ctrlKey ? barRows[0]!.bars[0] : row.bars[0]),
      End: () => (event.ctrlKey ? barRows.at(-1)!.bars.at(-1) : row.bars.at(-1)),
    };
    const go = moves[event.key];
    if (go) {
      event.preventDefault();
      focusBar(go());
    }
  };

  const today = column(chart.start, chart.businessDate);
  const trackWidth = { minWidth: `${days * (DAY_REM[days] ?? 4)}rem` };
  const autoDate = chart.start > chart.businessDate ? chart.start : chart.businessDate;

  return (
    <Popover open={open !== null} onOpenChange={value => !value && setOpen(null)}>
      <div className="
        mb-3 flex min-h-8 flex-wrap items-center justify-between gap-3
      "
      >
        <div className="text-sm">
          <p role="status" className={notice && !notice.error ? '' : 'sr-only'}>{notice && !notice.error ? notice.text : ''}</p>
          <p
            role="alert"
            className={notice?.error
              ? 'text-destructive'
              : `sr-only`}
          >
            {notice?.error ? notice.text : ''}
          </p>
        </div>
        {can.assign && autoDate < chart.end && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            pending={saving}
            onClick={() => startSaving(async () => {
              setNotice(null);
              const result = await props.tools.autoAssign({ ...props.property, input: { date: autoDate }, idempotencyKey: crypto.randomUUID() });
              if (result.ok) {
                const data = result.data as { assigned: number; unassigned: string[] };
                setNotice({ text: [t('auto_done', { count: data.assigned }), data.unassigned.length > 0 ? t('auto_left', { numbers: data.unassigned.join(', ') }) : ''].filter(Boolean).join(' '), error: false });
                router.refresh();
              } else {
                setNotice({ text: result.error.code === 'FORBIDDEN' ? t('error_forbidden') : t('auto_error'), error: true });
              }
            })}
          >
            {t('auto_assign', { date: formatAd(autoDate, locale) })}
          </Button>
        )}
      </div>
      <PopoverAnchor virtualRef={anchorRef} />
      <div
        ref={regionRef}
        role="region"
        aria-label={t('chart_label', { from: formatAd(chart.start, locale), to: formatAd(chart.days.at(-1)!, locale) })}
        aria-describedby="tape-keys"
        className="
          max-h-[calc(100dvh-15rem)] min-h-64 overflow-auto rounded-md border
          bg-card
        "
        style={{ '--tape-days': days, '--tape-today': today >= 0 && today < days ? `${(today / Math.max(days - 1, 1)) * 100}%` : '-200%' } as React.CSSProperties}
        onKeyDown={onKeyDown}
      >
        <p id="tape-keys" className="sr-only">{t('keys')}</p>
        <div className="w-max min-w-full">
          <div className="sticky top-0 z-20 flex border-b bg-card">
            <div className="
              sticky left-0 z-10 w-32 shrink-0 border-r bg-card px-3 py-2
              text-xs font-medium text-muted-foreground
            "
            >
              {t('column_room')}
            </div>
            <div className="flex flex-1" style={trackWidth}>
              {chart.days.map((night) => {
                const isToday = night === chart.businessDate;
                const dayNumber = Number(night.slice(8));
                return (
                  <div
                    key={night}
                    className={cn(`
                      flex-1 basis-0 border-l px-1 py-1.5 text-center text-xs
                      first:border-l-0
                    `, isToday
                      ? `text-foreground`
                      : `text-muted-foreground`)}
                  >
                    <time dateTime={night} className="block">{dayNumber === 1 ? formatAd(night, locale).split(' ')[1] : weekdays[dayOfWeek(night)]}</time>
                    <span className={cn('block num text-sm', isToday && `
                      font-semibold underline underline-offset-4
                    `)}
                    >
                      {digits(String(dayNumber))}
                    </span>
                    {isToday && <span className="sr-only">{t('business_date')}</span>}
                  </div>
                );
              })}
            </div>
          </div>
          {chart.types.length === 0 && (
            <p className="sticky left-0 px-4 py-6 text-sm text-muted-foreground">
              {t('empty')}
            </p>
          )}
          {rows.map((row) => {
            if ('type' in row) {
              const unassigned = row.type.unassigned.flat().length;
              return (
                <div key={row.key} className="flex border-b bg-muted text-xs">
                  <div className="
                    sticky left-0 flex items-baseline gap-2 bg-muted px-3 py-1.5
                    font-medium whitespace-nowrap
                  "
                  >
                    <span className="num">{row.type.code}</span>
                    <span className="font-normal">{row.type.name}</span>
                    <span className="font-normal text-foreground/70">{t('rooms_count', { count: row.type.rooms.length })}</span>
                    {unassigned > 0 && <span>{t('unassigned_count', { count: unassigned })}</span>}
                  </div>
                </div>
              );
            }
            return (
              <div
                key={row.key}
                role="group"
                aria-label={row.aria}
                data-row-key={row.key}
                className={cn(
                  `
                    flex min-h-9 border-b [contain-intrinsic-size:auto_2.25rem]
                    [content-visibility:auto]
                    last:border-b-0
                  `,
                  // The row a bar is dragged from paints above the rest, unclipped, so the bar stays visible
                  drag && row.bars.some(b => b.id === drag.barId) && `
                    relative z-20 [content-visibility:visible]
                  `,
                  drag?.mode === 'move' && drag.targetKey === row.key && drag.verdict === 'ok' && `
                    bg-accent
                  `,
                  drag?.mode === 'move' && drag.targetKey === row.key && (drag.verdict === 'taken' || drag.verdict === 'other_type') && `
                    bg-destructive/5 outline-1 -outline-offset-1
                    outline-destructive
                  `,
                )}
              >
                <div className="
                  sticky left-0 z-10 flex w-32 shrink-0 items-baseline
                  justify-between gap-2 border-r bg-card px-3 py-2 text-sm
                "
                >
                  {row.label}
                </div>
                <div className="relative flex-1 tape-track" style={trackWidth}>
                  {row.outOfService?.map((flag) => {
                    const span = barSpan({ ...flag, continuesBefore: flag.start === chart.start, continuesAfter: flag.end === chart.end }, chart, days);
                    return (
                      <span
                        key={flag.start}
                        className="
                          absolute bottom-0.5 h-0 border-b-2 border-dashed
                          border-muted-foreground
                        "
                        style={{ left: `${span.left * 100}%`, width: `${span.width * 100}%` }}
                        title={t('out_of_service_flag', { reason: flag.reason })}
                      >
                        <span className="sr-only">{t('out_of_service_flag', { reason: flag.reason })}</span>
                      </span>
                    );
                  })}
                  {row.bars.map((bar) => {
                    const span = barSpan(bar, chart, days);
                    const unassigned = row.roomId === null;
                    const status = bar.stay?.status;
                    const canMove = movable(bar);
                    const dragging = drag?.barId === bar.id;
                    return (
                      <button
                        key={bar.id}
                        id={`tape-bar-${bar.id}`}
                        type="button"
                        tabIndex={bar.id === current ? 0 : -1}
                        aria-haspopup="dialog"
                        aria-expanded={open?.id === bar.id}
                        aria-label={describe(bar)}
                        aria-busy={bar.id.startsWith('pending:') || undefined}
                        aria-keyshortcuts={[canMove && 'Alt+ArrowUp Alt+ArrowDown', resizable(bar, 'end') && 'Alt+ArrowLeft Alt+ArrowRight', resizable(bar, 'start') && 'Alt+Shift+ArrowLeft Alt+Shift+ArrowRight'].filter(Boolean).join(' ') || undefined}
                        className={cn(
                          `
                            absolute inset-y-1 flex items-center gap-1.5
                            overflow-hidden rounded-sm border px-1.5 text-left
                            text-xs whitespace-nowrap
                          `,
                          `
                            focus-visible:outline-2
                            focus-visible:outline-offset-1
                            focus-visible:outline-ring
                          `,
                          bar.continuesBefore && 'rounded-l-none border-l-0',
                          bar.continuesAfter && 'rounded-r-none border-r-0',
                          bar.kind === 'out_of_order'
                            ? 'border-border tape-hatch text-muted-foreground'
                            : unassigned
                              ? 'border-dashed border-foreground/70 bg-card'
                              : status === 'checked_in'
                                ? `
                                  border-primary bg-primary
                                  text-primary-foreground
                                `
                                : status === 'confirmed'
                                  ? `border-foreground/70 bg-card`
                                  : `
                                    border-border bg-card text-muted-foreground
                                  `,
                          open?.id === bar.id && `
                            outline-2 outline-offset-1 outline-ring
                          `,
                          canMove && 'cursor-grab touch-none',
                          dragging && `
                            z-30 cursor-grabbing outline-2 outline-offset-1
                            outline-ring
                          `,
                          bar.id.startsWith('pending:') && 'opacity-70',
                          // Outside the source filter: faded, not hidden, so the room doesn't look free
                          !inSource(bar, props.source ?? null) && 'opacity-35',
                        )}
                        style={{ left: `calc(${span.left * 100}% + 2px)`, width: `calc(${span.width * 100}% - 4px)` }}
                        onFocus={() => setActiveId(bar.id)}
                        onPointerDown={event => onPointerDown(event, bar, row)}
                        onPointerMove={onPointerMove}
                        onPointerUp={onPointerUp}
                        onLostPointerCapture={() => dragRef.current && !dragRef.current.started && (dragRef.current = null)}
                        onClick={(event) => {
                          if (suppressClickRef.current) {
                            suppressClickRef.current = false;
                            return;
                          }
                          anchorRef.current = event.currentTarget;
                          setActiveId(bar.id);
                          setOpen(open?.id === bar.id ? null : bar);
                        }}
                      >
                        {resizable(bar, 'start') && (
                          <span
                            aria-hidden
                            data-edge="start"
                            className="
                              absolute inset-y-0 left-0 w-2 cursor-ew-resize
                            "
                          />
                        )}
                        {resizable(bar, 'end') && (
                          <span
                            aria-hidden
                            data-edge="end"
                            className="
                              absolute inset-y-0 right-0 w-2 cursor-ew-resize
                            "
                          />
                        )}
                        {bar.kind === 'out_of_order'
                          ? <span className="truncate">{t('out_of_order')}</span>
                          : (
                              <>
                                <span className="truncate font-medium">{bar.stay!.guestName}</span>
                                {bar.stay!.channel && span.width * days >= (CODE_NIGHTS[days] ?? 99) && (
                                  <span className="
                                    shrink-0 rounded-sm border border-current/30
                                    px-1 text-[10px]/4
                                  "
                                  >
                                    {bar.stay!.channel}
                                  </span>
                                )}
                                {span.width * days >= (CODE_NIGHTS[days] ?? 99) && (
                                  <span className="num opacity-70">
                                    {bar.stay!.confirmationNo}
                                  </span>
                                )}
                              </>
                            )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <PopoverContent
        aria-label={open ? describe(open) : undefined}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          anchorRef.current?.focus();
        }}
      >
        {open && <BarDetails bar={open} unassigned={unassignedIds.has(open.id)} propertySlug={props.property.propertySlug} calendar={props.calendar} canBlock={can.block} />}
      </PopoverContent>
      <Sheet
        open={requote !== null}
        onOpenChange={(value) => {
          if (!value) {
            setRequote(null);
            setPending(null);
          }
        }}
      >
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {requote && (
            <TapeRequote
              key={requote.key}
              requote={requote}
              property={props.property}
              currency={props.currency}
              calendar={props.calendar}
              preview={props.tools.preview}
              modify={props.tools.modify}
              submissionKey={requote.key}
              onCancel={() => {
                setRequote(null);
                setPending(null);
              }}
              onDone={(message) => {
                setRequote(null);
                setNotice({ text: message, error: false });
                router.refresh();
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </Popover>
  );

  function describe(bar: TapeBar) {
    if (bar.kind === 'out_of_order') {
      return t('bar_out_of_order', { nights: `${formatAd(bar.start, locale)} – ${formatAd(addDays(bar.end, -1), locale)}`, reason: bar.reason ?? '' });
    }
    const nights = `${formatAd(bar.stay!.arrival, locale)} – ${formatAd(bar.stay!.departure, locale)}`;
    const described = t('bar_stay', {
      number: bar.stay!.confirmationNo,
      guest: bar.stay!.guestName,
      nights,
      status: unassignedIds.has(bar.id) ? t('no_room') : words.status[bar.stay!.status],
    });
    return bar.stay!.channel ? `${described}, ${t('booked_on', { channel: bar.stay!.channel })}` : described;
  }
}

function BarDetails(props: { bar: TapeBar; unassigned: boolean; propertySlug: string; calendar: FiscalCalendar; canBlock: boolean }) {
  const t = useTranslations('TapeChart');
  const words = useTapeWords();
  const { bar } = props;
  if (bar.kind === 'out_of_order') {
    return (
      <div className="space-y-3">
        <p className="font-semibold">{t('out_of_order')}</p>
        <dl className="space-y-1">
          <Detail label={t('detail_nights')}>
            <DualDate date={bar.start} calendar={props.calendar} />
            {addDays(bar.start, 1) !== bar.end && (
              <>
                {' – '}
                <DualDate date={addDays(bar.end, -1)} calendar={props.calendar} />
              </>
            )}
          </Detail>
          <Detail label={t('detail_reason')}>{bar.reason}</Detail>
        </dl>
        {props.canBlock && (
          <Link
            className="
              inline-block text-sm font-medium underline underline-offset-4
            "
            href={`/dashboard/${props.propertySlug}/room-blocks`}
          >
            {t('open_blocks')}
          </Link>
        )}
      </div>
    );
  }
  const stay = bar.stay!;
  const { unassigned } = props;
  return (
    <div className="space-y-3">
      <div>
        <p className="font-semibold">{stay.guestName}</p>
        <p className="num text-xs text-muted-foreground">{stay.confirmationNo}</p>
      </div>
      <dl className="space-y-1">
        <Detail label={t('detail_arrival')}><DualDate date={stay.arrival} calendar={props.calendar} /></Detail>
        <Detail label={t('detail_departure')}><DualDate date={stay.departure} calendar={props.calendar} /></Detail>
        <Detail label={t('detail_guests')}>{t('guests', { adults: stay.adults, children: stay.children })}</Detail>
        <Detail label={t('detail_status')}>{unassigned ? t('no_room') : words.status[stay.status]}</Detail>
        {stay.channel && (
          <Detail label={t('detail_channel')}>
            {stay.channel}
            {stay.channelRef && (
              <span className="block num text-xs text-muted-foreground">
                {stay.channelRef}
              </span>
            )}
          </Detail>
        )}
      </dl>
      <Link
        className="
          inline-block text-sm font-medium underline underline-offset-4
        "
        href={`/dashboard/${props.propertySlug}/reservations/${stay.reservationId}`}
      >
        {unassigned ? t('open_to_assign') : t('open_reservation')}
      </Link>
    </div>
  );
}

function Detail(props: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_1fr] gap-2">
      <dt className="text-muted-foreground">{props.label}</dt>
      <dd>{props.children}</dd>
    </div>
  );
}

/** A bar by id, or with `byReservation` the first bar of that reservation. */
function findBar(chart: TapeChartData, id: string, byReservation = false): TapeBar | undefined {
  return chart.types.flatMap(t => [...t.rooms.flatMap(r => r.bars), ...t.unassigned.flat()]).find(b => (byReservation ? b.stay?.reservationId === id : b.id === id));
}
