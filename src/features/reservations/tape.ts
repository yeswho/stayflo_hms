import { addDays, daysBetween } from '@/utils/BusinessDate';

/**
 * The tape chart's shape (FR-7.1, Unit 2.5): rooms grouped by type across a window of nights, with the
 * stays and blocks that hold them and, per type, the nights of active stays that have no room yet. Pure,
 * so the client renders it and the query builds it with the same rules.
 */

export const TAPE_WINDOWS = [7, 14, 31] as const;

/** The sources the tape chart filters by (Unit 9.5). */
export const TAPE_SOURCES = ['ota', 'direct', 'portal', 'phone', 'email', 'walk_in', 'import'] as const;
export type TapeSource = (typeof TAPE_SOURCES)[number];

/** Whether a bar is in the source filter: out-of-order bars and an unset filter match everything. */
export const inSource = (bar: { stay: { source: string } | null }, source: TapeSource | null) =>
  source === null || bar.stay === null || bar.stay.source === source;
export type TapeWindow = (typeof TAPE_WINDOWS)[number];

/** Nights `[start, end)`, like stays and holds. */
export type NightRange = { start: string; end: string };

export type TapeStay = {
  reservationId: string;
  confirmationNo: string;
  guestName: string;
  status: 'confirmed' | 'checked_in' | 'checked_out' | 'cancelled' | 'no_show';
  arrival: string;
  departure: string;
  adults: number;
  children: number;
  /** What a modification sends back unchanged (Unit 2.6 resizes a stay through modifyReservation). */
  version: number;
  roomTypeId: string;
  ratePlanId: string;
  guarantee: 'none' | 'card' | 'deposit' | 'company';
  specialRequests: string | null;
  /** Where the booking came from, and for a channel booking its OTA and the OTA's code (Unit 9.5). */
  source: 'walk_in' | 'phone' | 'email' | 'ota' | 'direct' | 'import' | 'portal';
  channel: string | null;
  channelRef: string | null;
};

export type TapeBar = NightRange & {
  /** The hold's id, or `unassigned:<reservation>:<start>` for nights without a room. */
  id: string;
  kind: 'stay' | 'out_of_order';
  /** The hold goes on past the window's edge. */
  continuesBefore: boolean;
  continuesAfter: boolean;
  stay: TapeStay | null;
  reason: string | null;
};

export type TapeRoom = {
  id: string;
  number: string;
  floor: string | null;
  hkStatus: 'clean' | 'dirty' | 'inspected' | 'pickup';
  bars: TapeBar[];
  /** Out-of-service blocks only flag a room (FR-3.3): they can sit under a stay. */
  outOfService: (NightRange & { reason: string })[];
};

export type TapeType = {
  id: string;
  code: string;
  name: string;
  rooms: TapeRoom[];
  /** Unassigned nights packed into as few lanes as needed, none overlapping within a lane. */
  unassigned: TapeBar[][];
};

export type TapeChart = NightRange & {
  days: string[];
  businessDate: string;
  types: TapeType[];
};

/** The part of `range` inside `window`, or null. */
export function clip(range: NightRange, window: NightRange): NightRange | null {
  const start = range.start > window.start ? range.start : window.start;
  const end = range.end < window.end ? range.end : window.end;
  return start < end ? { start, end } : null;
}

/** The nights of `range` that none of `covered` holds, as ranges in date order. */
export function uncovered(range: NightRange, covered: NightRange[]): NightRange[] {
  const gaps: NightRange[] = [];
  let cursor = range.start;
  for (const c of [...covered].sort((a, b) => (a.start < b.start ? -1 : 1))) {
    if (c.end <= cursor || c.start >= range.end) {
      continue;
    }
    if (c.start > cursor) {
      gaps.push({ start: cursor, end: c.start });
    }
    cursor = c.end > cursor ? c.end : cursor;
    if (cursor >= range.end) {
      break;
    }
  }
  if (cursor < range.end) {
    gaps.push({ start: cursor, end: range.end });
  }
  return gaps;
}

/** First-fit packing by start date: each bar goes in the first lane whose last bar has ended. Stable. */
export function packLanes<T extends NightRange>(bars: T[]): T[][] {
  const lanes: T[][] = [];
  // Longer bars first on the same night; ties keep the caller's order
  for (const bar of [...bars].sort((a, b) => (a.start === b.start ? (a.end === b.end ? 0 : a.end < b.end ? 1 : -1) : a.start < b.start ? -1 : 1))) {
    const lane = lanes.find(l => l.at(-1)!.end <= bar.start);
    if (lane) {
      lane.push(bar);
    } else {
      lanes.push([bar]);
    }
  }
  return lanes;
}

/** The window's nights, from `start` for `days`. */
export function windowDays(start: string, days: number): string[] {
  return Array.from({ length: days }, (_, i) => addDays(start, i));
}

/** Column of `date` in a window starting at `start` (0-based), for grid placement. */
export function column(start: string, date: string): number {
  return daysBetween(start, date);
}

/**
 * Where a bar sits on its row, as fractions of the window: from the middle of its first night (arrival
 * afternoon) to the middle of the day after its last (departure morning), so back-to-back stays meet on
 * the changeover day. A bar running past an edge is cut square at it.
 */
export function barSpan(bar: NightRange & { continuesBefore: boolean; continuesAfter: boolean }, window: NightRange, days: number) {
  const left = bar.continuesBefore ? 0 : (column(window.start, bar.start) + 0.5) / days;
  const right = bar.continuesAfter ? 1 : Math.min((column(window.start, bar.end) + 0.5) / days, 1);
  return { left, width: right - left };
}

// Changes the tape chart makes (Unit 2.6). The chart shows each one at once with these, before the server
// answers, and drops it again if the server refuses.

/** The longest stay one booking covers (as ModifyReservationInput). */
export { MAX_STAY_NIGHTS } from './model';

/**
 * The first night a drag of `bar` moves: its own first night, but never one before the business date
 * (past nights keep their room). Null when the bar has nothing left to move.
 */
export function moveStart(bar: TapeBar, businessDate: string): string | null {
  const stay = bar.stay;
  if (!stay || bar.kind !== 'stay' || (stay.status !== 'confirmed' && stay.status !== 'checked_in')) {
    return null;
  }
  const first = bar.continuesBefore ? stay.arrival : bar.start;
  const from = first > businessDate ? first : businessDate;
  const last = bar.continuesAfter ? stay.departure : bar.end;
  return from < last ? from : null;
}

/** What holds a row on the nights `[from, departure)` other than this stay: a conflict for a move. */
export function conflictIn(bars: TapeBar[], reservationId: string, nights: NightRange): TapeBar | null {
  return bars.find(b => b.stay?.reservationId !== reservationId && b.start < nights.end && b.end > nights.start) ?? null;
}

type Placed = { bars: TapeBar[]; window: NightRange };

/** A bar for `range` of `stay` in the window, or null when none of it shows. */
function placed(id: string, stay: TapeStay, range: NightRange, window: NightRange): TapeBar | null {
  const shown = clip(range, window);
  return shown && { id, kind: 'stay', ...shown, continuesBefore: range.start < window.start, continuesAfter: range.end > window.end, stay, reason: null };
}

/** Each bar's nights as far as the chart knows them: a bar cut at an edge runs on to its stay's end. */
function fullRange(bar: TapeBar): NightRange {
  return { start: bar.continuesBefore ? bar.stay!.arrival : bar.start, end: bar.continuesAfter ? bar.stay!.departure : bar.end };
}

function mapBars(chart: TapeChart, change: (bar: TapeBar, w: Placed) => TapeBar | null, add: (type: TapeType) => { room?: string; unassigned?: TapeBar[] }): TapeChart {
  const window = { start: chart.start, end: chart.end };
  const keep = (bars: TapeBar[]) => bars.flatMap(b => change(b, { bars, window }) ?? []);
  return {
    ...chart,
    types: chart.types.map((type) => {
      const extra = add(type);
      const rooms = type.rooms.map((room) => {
        const bars = keep(room.bars);
        const added = extra.room === room.id ? extra.unassigned ?? [] : [];
        return { ...room, bars: [...bars, ...added].sort((a, b) => (a.start < b.start ? -1 : 1)) };
      });
      const unassigned = keep(type.unassigned.flat());
      return { ...type, rooms, unassigned: packLanes([...unassigned, ...(extra.room ? [] : extra.unassigned ?? [])]) };
    }),
  };
}

/** The chart with a stay's nights from `from` on in `roomId`, or in its type's no-room lane for null. */
export function applyMove(chart: TapeChart, move: { reservationId: string; from: string; roomId: string | null }): TapeChart {
  const window = { start: chart.start, end: chart.end };
  const stay = chart.types.flatMap(t => [...t.rooms.flatMap(r => r.bars), ...t.unassigned.flat()]).find(b => b.stay?.reservationId === move.reservationId)?.stay;
  if (!stay) {
    return chart;
  }
  const moved = placed(`pending:${move.reservationId}`, stay, { start: move.from, end: stay.departure }, window);
  return mapBars(
    chart,
    (bar) => {
      if (bar.stay?.reservationId !== move.reservationId) {
        return bar;
      }
      const range = fullRange(bar);
      // Nights before the move stay where they are
      return range.start >= move.from ? null : placed(bar.id, stay, { start: range.start, end: range.end < move.from ? range.end : move.from }, window);
    },
    type => (type.id === stay.roomTypeId && moved ? { room: move.roomId ?? undefined, unassigned: [moved] } : {}),
  );
}

/** The chart with a stay's dates changed: its first piece starts on `arrival`, its last ends on `departure`. */
export function applyResize(chart: TapeChart, resize: { reservationId: string; arrival: string; departure: string }): TapeChart {
  const window = { start: chart.start, end: chart.end };
  return mapBars(
    chart,
    (bar) => {
      if (bar.stay?.reservationId !== resize.reservationId) {
        return bar;
      }
      const old = bar.stay;
      const range = fullRange(bar);
      const start = range.start === old.arrival ? resize.arrival : range.start > resize.arrival ? range.start : resize.arrival;
      const end = range.end === old.departure ? resize.departure : range.end < resize.departure ? range.end : resize.departure;
      return start < end ? placed(bar.id, { ...old, arrival: resize.arrival, departure: resize.departure }, { start, end }, window) : null;
    },
    () => ({}),
  );
}
