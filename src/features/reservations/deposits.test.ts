import { describe, expect, it } from 'vitest';
import { depositStatus, depositsToRemind } from './deposits';

const schedule = [
  { id: 'b', dueDate: '2026-12-20', amountMinor: 30_000_00n },
  { id: 'a', dueDate: '2026-12-01', amountMinor: 20_000_00n },
  { id: 'c', dueDate: '2027-01-05', amountMinor: 10_000_00n },
];

describe('depositStatus', () => {
  it('pays the earliest deposit first and carries the rest forward', () => {
    const status = depositStatus(schedule, 25_000_00n, '2026-12-07');

    expect(status.lines.map(l => [l.id, l.paidMinor, l.state])).toEqual([['a', 20_000_00n, 'paid'], ['b', 5_000_00n, 'part_paid'], ['c', 0n, 'due']]);
    expect(status).toMatchObject({ scheduledMinor: 60_000_00n, paidMinor: 25_000_00n, outstandingMinor: 35_000_00n, overdueMinor: 0n });
  });

  it('marks what is unpaid after its due date overdue, part paid or not', () => {
    const status = depositStatus(schedule, 5_000_00n, '2026-12-21');

    expect(status.lines.map(l => l.state)).toEqual(['overdue', 'overdue', 'due']);
    expect(status.overdueMinor).toBe(45_000_00n);
  });

  it('treats a net refund as nothing paid, and an overpayment as everything paid', () => {
    expect(depositStatus(schedule, -1_000_00n, '2026-12-07')).toMatchObject({ paidMinor: 0n, outstandingMinor: 60_000_00n });
    expect(depositStatus(schedule, 99_000_00n, '2026-12-07')).toMatchObject({ outstandingMinor: 0n, overdueMinor: 0n });
    expect(depositStatus([], 0n, '2026-12-07')).toMatchObject({ lines: [], scheduledMinor: 0n });
  });
});

describe('depositsToRemind', () => {
  it('reminds once of an unpaid deposit within the window', () => {
    const lines = depositStatus(schedule.map((d, i) => ({ ...d, remindedAt: i === 1 ? new Date() : null })), 0n, '2026-12-07').lines;

    // a (Dec 1) was reminded; b (Dec 20) falls inside a window to Dec 20; c is later
    expect(depositsToRemind(lines, '2026-12-20').map(l => l.id)).toEqual(['b']);
    expect(depositsToRemind(lines, '2026-12-19')).toEqual([]);
  });
});
