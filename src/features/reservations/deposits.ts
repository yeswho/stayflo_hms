// A group block's deposit schedule against what the group has paid (Unit 12.1). Pure: the service reads the
// schedule and the payments on the block's house account; the page and the reminder job read the result.

/** How many days before a deposit falls due the group's contact is reminded, once. */
export const DEPOSIT_REMINDER_DAYS = 3;

type DepositState = 'paid' | 'part_paid' | 'due' | 'overdue';

export type ScheduledDeposit = { id: string; dueDate: string; amountMinor: bigint };

export type DepositLine<T extends ScheduledDeposit> = T & { paidMinor: bigint; state: DepositState };

/**
 * Spreads what was paid over the schedule, earliest due first: a deposit is paid once everything due before
 * it is. One not fully paid is overdue after its due date, else due (or part paid).
 */
export function depositStatus<T extends ScheduledDeposit>(schedule: T[], paidMinor: bigint, businessDate: string) {
  let left = paidMinor > 0n ? paidMinor : 0n;
  const lines: DepositLine<T>[] = [...schedule]
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .map((deposit) => {
      const paid = left >= deposit.amountMinor ? deposit.amountMinor : left;
      left -= paid;
      const state: DepositState = paid === deposit.amountMinor
        ? 'paid'
        : deposit.dueDate < businessDate
          ? 'overdue'
          : paid > 0n ? 'part_paid' : 'due';
      return { ...deposit, paidMinor: paid, state };
    });
  const scheduledMinor = lines.reduce((sum, l) => sum + l.amountMinor, 0n);
  const coveredMinor = lines.reduce((sum, l) => sum + l.paidMinor, 0n);
  return {
    lines,
    scheduledMinor,
    paidMinor: paidMinor > 0n ? paidMinor : 0n,
    outstandingMinor: scheduledMinor - coveredMinor,
    overdueMinor: lines.filter(l => l.state === 'overdue').reduce((sum, l) => sum + l.amountMinor - l.paidMinor, 0n),
  };
}

/** Deposits whose reminder is due: not fully paid, due within the reminder window, not reminded yet. */
export function depositsToRemind<T extends ScheduledDeposit & { remindedAt: Date | null }>(lines: DepositLine<T>[], remindFrom: string) {
  return lines.filter(l => l.state !== 'paid' && l.remindedAt === null && l.dueDate <= remindFrom);
}
