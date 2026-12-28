import type { TapeBar, TapeChart, TapeRoom, TapeStay } from './tape';
import { describe, expect, it } from 'vitest';
import { applyMove, applyResize, clip, conflictIn, moveStart, packLanes, uncovered, windowDays } from './tape';

const r = (start: number, end: number) => ({ start: `2026-12-${String(start).padStart(2, '0')}`, end: `2026-12-${String(end).padStart(2, '0')}` });

describe('tape chart layout', () => {
  it('clips a stay to the window, or drops it', () => {
    expect(clip(r(1, 9), r(3, 6))).toEqual(r(3, 6));
    expect(clip(r(4, 5), r(3, 6))).toEqual(r(4, 5));
    // [) bounds: a stay leaving on the window's first day isn't in it
    expect(clip(r(1, 3), r(3, 6))).toBeNull();
  });

  it('finds the nights no hold covers', () => {
    expect(uncovered(r(1, 6), [])).toEqual([r(1, 6)]);
    expect(uncovered(r(1, 6), [r(1, 6)])).toEqual([]);
    expect(uncovered(r(1, 6), [r(3, 4), r(1, 2)])).toEqual([r(2, 3), r(4, 6)]);
    expect(uncovered(r(3, 6), [r(1, 4), r(5, 9)])).toEqual([r(4, 5)]);
  });

  it('packs overlapping bars into the fewest lanes, back-to-back stays sharing one', () => {
    const lanes = packLanes([{ id: 'c', ...r(4, 6) }, { id: 'a', ...r(1, 4) }, { id: 'b', ...r(2, 5) }, { id: 'd', ...r(5, 7) }]);

    expect(lanes.map(lane => lane.map(bar => bar.id))).toEqual([['a', 'c'], ['b', 'd']]);
  });

  it('lists the window\'s nights across a month end', () => {
    expect(windowDays('2026-12-30', 3)).toEqual(['2026-12-30', '2026-12-31', '2027-01-01']);
  });
});

describe('tape chart changes (Unit 2.6)', () => {
  const W = r(7, 14);
  const stay = (id: string, a: number, d: number, status: TapeStay['status'] = 'confirmed'): TapeStay => ({
    reservationId: id,
    confirmationNo: id,
    guestName: id,
    status,
    arrival: r(a, d).start,
    departure: r(a, d).end,
    adults: 2,
    children: 0,
    version: 1,
    roomTypeId: 'T',
    ratePlanId: 'P',
    guarantee: 'none',
    specialRequests: null,
    source: 'phone',
    channel: null,
    channelRef: null,
  });
  const bar = (s: TapeStay, a: number, d: number): TapeBar => {
    const range = r(a, d);
    const shown = clip(range, W)!;
    return { id: `${s.reservationId}@${a}`, kind: 'stay', ...shown, continuesBefore: range.start < W.start, continuesAfter: range.end > W.end, stay: s, reason: null };
  };
  const room = (id: string, bars: TapeBar[]): TapeRoom => ({ id, number: id, floor: null, hkStatus: 'clean', bars, outOfService: [] });
  const a = stay('A', 8, 11);
  const b = stay('B', 5, 9, 'checked_in');
  const c = stay('C', 10, 12);
  const chart: TapeChart = {
    ...W,
    days: windowDays(W.start, 7),
    businessDate: r(7, 8).start,
    types: [{ id: 'T', code: 'T', name: 'T', rooms: [room('101', [bar(a, 8, 11)]), room('102', [bar(b, 5, 9)])], unassigned: [[bar(c, 10, 12)]] }],
  };
  const show = (x: TapeChart) => x.types[0]!.rooms.map(rm => `${rm.id}: ${rm.bars.map(bb => `${bb.stay!.reservationId} ${bb.start.slice(8)}-${bb.end.slice(8)}${bb.continuesBefore ? '<' : ''}`).join(' ')}`)
    .concat(`none: ${x.types[0]!.unassigned.flat().map(bb => `${bb.stay!.reservationId} ${bb.start.slice(8)}-${bb.end.slice(8)}`).join(' ')}`);

  it('moves only the nights from the business date on, never past ones', () => {
    expect(moveStart(chart.types[0]!.rooms[1]!.bars[0]!, chart.businessDate)).toBe(r(7, 8).start);
    expect(moveStart(chart.types[0]!.rooms[0]!.bars[0]!, chart.businessDate)).toBe(r(8, 9).start);
    expect(moveStart({ ...chart.types[0]!.rooms[1]!.bars[0]!, stay: { ...b, status: 'checked_out' } }, chart.businessDate)).toBeNull();
    // A stay that has already left keeps its room
    expect(moveStart(bar(stay('D', 5, 7), 5, 8), r(9, 10).start)).toBeNull();
  });

  it('finds what else holds a row on the nights a move needs', () => {
    expect(conflictIn(chart.types[0]!.rooms[0]!.bars, 'C', r(10, 12))?.stay?.reservationId).toBe('A');
    expect(conflictIn(chart.types[0]!.rooms[1]!.bars, 'C', r(10, 12))).toBeNull();
    // [) bounds: arriving the day A leaves is fine
    expect(conflictIn(chart.types[0]!.rooms[0]!.bars, 'C', r(11, 12))).toBeNull();
  });

  it('shows a move at once: into a room, mid-stay from the business date, or back to no room', () => {
    expect(show(applyMove(chart, { reservationId: 'C', from: c.arrival, roomId: '102' }))).toEqual(['101: A 08-11', '102: B 07-09< C 10-12', 'none: ']);
    // An in-house stay moves from tonight; its earlier nights stay in 102, before the window
    expect(show(applyMove(chart, { reservationId: 'B', from: r(7, 8).start, roomId: null }))).toEqual(['101: A 08-11', '102: ', 'none: B 07-09 C 10-12']);
    expect(show(applyMove(chart, { reservationId: 'A', from: r(9, 10).start, roomId: null }))).toEqual(['101: A 08-09', '102: B 07-09<', 'none: A 09-11 C 10-12']);
  });

  it('shows new dates at once, keeping the stay in its room', () => {
    expect(show(applyResize(chart, { reservationId: 'A', arrival: a.arrival, departure: r(8, 13).end }))).toEqual(['101: A 08-13', '102: B 07-09<', 'none: C 10-12']);
    expect(show(applyResize(chart, { reservationId: 'C', arrival: r(11, 12).start, departure: c.departure }))).toEqual(['101: A 08-11', '102: B 07-09<', 'none: C 11-12']);
  });
});
