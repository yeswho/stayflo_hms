import type { AccountMap, JournalPosting, PaymentMethod } from '../journal';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import { and, asc, eq, inArray, isNull, lte } from 'drizzle-orm';
import { folioPosting, payment } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { buildJournal, JournalMappingError } from '../journal';
import { account, chargeCode, journalEntry, journalLine, taxCode } from '../schema';
import 'server-only';

// Journalizing folio postings (FR-12.3, Unit 4.7). Night audit (Unit 4.10) calls journalizeBusinessDate
// for the day it closes; an accountant can also run it for the days so far. Idempotent: it takes only
// postings not yet journaled, locks them, writes one balanced entry and marks each posting with it, so a
// second run (or one racing it) finds nothing left and writes nothing.

type Scope = { orgId: string; propertyId: string };
type Audit = (entry: AuditEntry) => Promise<void>;

/** Which account each method's money is in: wallets clear through one account; "other" is treated as bank. */
const METHOD_ROLE: Record<PaymentMethod, 'cash' | 'bank' | 'card_clearing' | 'wallet_clearing'> = {
  cash: 'cash',
  card_terminal: 'card_clearing',
  bank: 'bank',
  khalti: 'wallet_clearing',
  fonepay: 'wallet_clearing',
  // Online gateways settle to the bank later, net of fees, like the wallets (Unit 12.4)
  stripe: 'wallet_clearing',
  razorpay: 'wallet_clearing',
  other: 'bank',
};

async function accountMap(tx: DbExecutor, scope: Scope): Promise<AccountMap> {
  const where = (table: typeof account | typeof chargeCode | typeof taxCode) => and(eq(table.orgId, scope.orgId), eq(table.propertyId, scope.propertyId));
  const roles = new Map<string, string>();
  for (const row of await tx.select({ id: account.id, key: account.systemKey }).from(account).where(where(account))) {
    if (row.key) {
      roles.set(row.key, row.id);
    }
  }
  const guestLedger = roles.get('guest_ledger');
  const rounding = roles.get('rounding');
  if (!guestLedger || !rounding) {
    throw new DomainError('CONFLICT', 'The chart of accounts has no guest ledger or rounding account.', { fieldErrors: { accounts: ['not_set_up'] } });
  }
  const methods = Object.fromEntries(Object.entries(METHOD_ROLE).flatMap(([method, role]) => (roles.has(role) ? [[method, roles.get(role)!]] : [])));
  const revenue = new Map((await tx.select({ id: chargeCode.id, account: chargeCode.revenueAccountId }).from(chargeCode).where(where(chargeCode))).map(r => [r.id, r.account]));
  const taxes = new Map((await tx.select({ id: taxCode.id, account: taxCode.accountId }).from(taxCode).where(where(taxCode))).map(r => [r.id, r.account]));
  return { guestLedger, rounding, methods, revenue, taxes, cityLedger: roles.get('city_ledger') };
}

/**
 * Journalizes the postings of one business date that aren't journaled yet: one balanced entry, summed by
 * account, and each posting marked with it. Returns null when there is nothing to journalize.
 */
export async function journalizeBusinessDate(tx: DbExecutor, scope: Scope, businessDate: string, createdBy: string) {
  // Lock the waiting postings: a concurrent run waits here, then finds them journaled and skips them
  const rows = await tx
    .select({
      id: folioPosting.id,
      kind: folioPosting.kind,
      amountMinor: folioPosting.amountMinor,
      chargeCodeId: folioPosting.chargeCodeId,
      taxCodeId: folioPosting.taxCodeId,
      method: payment.method,
    })
    .from(folioPosting)
    .leftJoin(payment, eq(payment.postingId, folioPosting.id))
    .where(and(
      eq(folioPosting.orgId, scope.orgId),
      eq(folioPosting.propertyId, scope.propertyId),
      eq(folioPosting.businessDate, businessDate),
      isNull(folioPosting.journalEntryId),
    ))
    .orderBy(asc(folioPosting.createdAt), asc(folioPosting.id))
    .for('update', { of: folioPosting });
  if (rows.length === 0) {
    return null;
  }
  const map = await accountMap(tx, scope);
  let lines;
  try {
    lines = buildJournal(rows as JournalPosting[], map);
  } catch (error) {
    if (error instanceof JournalMappingError) {
      throw new DomainError('CONFLICT', error.message, { fieldErrors: { accounts: ['unmapped', error.missing] }, cause: error });
    }
    throw error;
  }
  const ids = rows.map(row => row.id);
  // Only zero amounts: an entry needs lines, so they wait for a day with real postings to ride along with
  if (lines.length === 0) {
    return null;
  }
  const [entry] = await tx
    .insert(journalEntry)
    .values({ orgId: scope.orgId, propertyId: scope.propertyId, businessDate, source: 'folio_postings', memo: `Folio postings of ${businessDate}`, createdBy })
    .returning({ id: journalEntry.id });
  await tx.insert(journalLine).values(lines.map(line => ({ orgId: scope.orgId, propertyId: scope.propertyId, entryId: entry!.id, ...line })));
  await tx.update(folioPosting).set({ journalEntryId: entry!.id }).where(inArray(folioPosting.id, ids));
  const totalMinor = lines.reduce((sum, line) => sum + line.debitMinor, 0n);
  return { entryId: entry!.id, businessDate, postings: ids.length, lines: lines.length, totalMinor };
}

/**
 * Journalizes every business date up to `through` that has postings waiting (Unit 4.7's "post to the
 * journal" for an accountant; night audit uses journalizeBusinessDate for its own day).
 */
export async function journalizeThrough(tx: DbExecutor, scope: Scope & { userId: string }, through: string, audit: Audit) {
  const dates = await tx
    .selectDistinct({ businessDate: folioPosting.businessDate })
    .from(folioPosting)
    .where(and(eq(folioPosting.orgId, scope.orgId), eq(folioPosting.propertyId, scope.propertyId), isNull(folioPosting.journalEntryId), lte(folioPosting.businessDate, through)))
    .orderBy(asc(folioPosting.businessDate));
  const entries = [];
  for (const { businessDate } of dates) {
    const entry = await journalizeBusinessDate(tx, scope, businessDate, scope.userId);
    if (entry) {
      entries.push(entry);
      await audit({ action: 'journal.post', entityType: 'journal_entry', entityId: entry.entryId, after: { businessDate, postings: entry.postings, totalMinor: entry.totalMinor.toString() } });
    }
  }
  if (entries.length === 0) {
    await audit({ action: 'journal.post', entityType: 'journal_entry', entityId: scope.propertyId, after: { entries: 0 } });
  }
  return { entries: entries.map(entry => ({ ...entry, totalMinor: entry.totalMinor.toString() })) };
}

/** The property's role accounts (`city_ledger`, `cash`, `bank`, …) by role, for entries written directly. */
export async function roleAccounts(tx: DbExecutor, scope: Scope): Promise<ReadonlyMap<string, string>> {
  const rows = await tx.select({ id: account.id, key: account.systemKey }).from(account).where(and(eq(account.orgId, scope.orgId), eq(account.propertyId, scope.propertyId)));
  return new Map(rows.flatMap(row => (row.key ? [[row.key, row.id] as const] : [])));
}

/** The account a payment method's money sits in (cash → cash, card → card clearing, bank and other → bank). */
export const METHOD_ACCOUNT_ROLE = METHOD_ROLE;

/**
 * Writes one balanced entry now, on the property's business date (Unit 11.3: a company's payment or a
 * write-off; Unit 15.1: a vendor's bill, payment, credit or cancellation; none of them folio postings). The deferred trigger refuses an unbalanced entry at COMMIT;
 * this refuses one before it is written.
 */
export async function postJournalEntry(
  tx: DbExecutor,
  scope: Scope,
  entry: {
    businessDate: string;
    source: 'city_ledger' | 'payables' | 'expense' | 'cash' | 'stores';
    memo: string;
    createdBy: string;
    /** The entry this one reverses (Unit 15.1: a cancelled bill); each entry is reversed at most once. */
    reversesEntryId?: string;
    lines: ReadonlyArray<{ accountId: string; debitMinor: bigint; creditMinor: bigint }>;
  },
): Promise<string> {
  const debits = entry.lines.reduce((sum, line) => sum + line.debitMinor, 0n);
  const credits = entry.lines.reduce((sum, line) => sum + line.creditMinor, 0n);
  if (entry.lines.length === 0 || debits !== credits || debits === 0n) {
    throw new Error(`Unbalanced journal entry: debits ${debits}, credits ${credits}`);
  }
  const [row] = await tx
    .insert(journalEntry)
    .values({ orgId: scope.orgId, propertyId: scope.propertyId, businessDate: entry.businessDate, source: entry.source, memo: entry.memo.slice(0, 200), reversesEntryId: entry.reversesEntryId ?? null, createdBy: entry.createdBy })
    .returning({ id: journalEntry.id });
  await tx.insert(journalLine).values(entry.lines.map(line => ({ orgId: scope.orgId, propertyId: scope.propertyId, entryId: row!.id, ...line })));
  return row!.id;
}
