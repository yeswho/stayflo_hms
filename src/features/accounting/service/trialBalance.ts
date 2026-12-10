import type { DbExecutor } from '@/server/db';
import { and, asc, eq, lte, sql } from 'drizzle-orm';
import { account, journalEntry, journalLine } from '../schema';
import 'server-only';

type Scope = { orgId: string; propertyId: string };

/**
 * Each account's balance from the journal as of a business date (FR-12.3), netted to a debit or a credit,
 * with the two totals (always equal). The trial balance page (Unit 4.7) and the reports (Unit 4.11) use it.
 */
export async function trialBalanceRows(tx: DbExecutor, scope: Scope, asOf: string) {
  const sums = await tx
    .select({
      accountId: account.id,
      code: account.code,
      name: account.name,
      type: account.type,
      net: sql<string>`sum(${journalLine.debitMinor} - ${journalLine.creditMinor})::text`,
    })
    .from(journalLine)
    .innerJoin(journalEntry, eq(journalEntry.id, journalLine.entryId))
    .innerJoin(account, eq(account.id, journalLine.accountId))
    .where(and(eq(journalLine.orgId, scope.orgId), eq(journalLine.propertyId, scope.propertyId), lte(journalEntry.businessDate, asOf)))
    .groupBy(account.id, account.code, account.name, account.type)
    .orderBy(asc(account.code));
  let debit = 0n;
  let credit = 0n;
  const rows = sums.map(({ net, ...row }) => {
    const balance = BigInt(net);
    debit += balance > 0n ? balance : 0n;
    credit += balance < 0n ? -balance : 0n;
    /** The account's net balance on its side: one of the two is "0". Minor units as strings. */
    return { ...row, debitMinor: (balance > 0n ? balance : 0n).toString(), creditMinor: (balance < 0n ? -balance : 0n).toString() };
  });
  return { rows, debit, credit };
}
