import type { RecordArPaymentData, SendStatementData, TransferToCityLedgerData, WriteOffData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, asc, eq, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { METHOD_ACCOUNT_ROLE, postJournalEntry, roleAccounts } from '@/features/accounting';
import { balanceOf, lockFolio, postCityLedgerTransfer } from '@/features/folio';
import { invoiceNumber, invoiceWindow } from '@/features/invoicing';
import { account, folio, guest, invoice, reservation } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { can } from '@/server/rbac';
import { addDays } from '@/utils/BusinessDate';
import { minorDigits, toDecimalString, toMinor } from '@/utils/money';
import { agingOf, allocateOldestFirst } from '../aging';
import { arAllocation, arItem, arPayment, arWriteOff, companyAccount } from '../schema';
import { availableUnder, lockCompanyAccount } from './accounts';
import 'server-only';

// The city ledger (Unit 11.3, ADR-035, FR-23.3). A window's balance is billed to a company account by one
// `transfer` posting on the folio (journaled at night audit: Dr City ledger, Cr Guest ledger) and one open
// item. Payments are allocated to items and journaled at once (Dr cash or bank, Cr City ledger); write-offs
// too (Dr the expense account, Cr City ledger). Each change locks the company account first, so two of
// them on one account queue and an item's open amount is never over-allocated.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };

const field = (name: string, reason: string, message: string, code: 'VALIDATION_ERROR' | 'CONFLICT' | 'NOT_FOUND' | 'FORBIDDEN' = 'VALIDATION_ERROR', ...detail: string[]) =>
  new DomainError(code, message, { fieldErrors: { [name]: [reason, ...detail] } });

/** Σ allocations and Σ write-offs per item, as of a business date (null: now). */
function settledSql(asOf: string | null) {
  const allocated = asOf
    ? sql`(select coalesce(sum(a.amount_minor), 0) from ar_allocation a join ar_payment p on p.id = a.payment_id where a.item_id = ${arItem.id} and p.business_date <= ${asOf})`
    : sql`(select coalesce(sum(a.amount_minor), 0) from ar_allocation a where a.item_id = ${arItem.id})`;
  const written = asOf
    ? sql`(select coalesce(sum(w.amount_minor), 0) from ar_write_off w where w.item_id = ${arItem.id} and w.business_date <= ${asOf})`
    : sql`(select coalesce(sum(w.amount_minor), 0) from ar_write_off w where w.item_id = ${arItem.id})`;
  return { allocated, written };
}

export type OpenItem = { id: string; businessDate: string; dueDate: string; description: string; folioId: string; amountMinor: bigint; openMinor: bigint };

/**
 * An account's items with what is still open on each, oldest first; as of a business date (items billed
 * by then, less what was paid or written off by then) or now. `openOnly` drops the settled ones.
 */
export async function itemsOf(tx: DbExecutor, scope: Scope, companyAccountId: string, options: { asOf?: string; openOnly?: boolean } = {}): Promise<OpenItem[]> {
  const { allocated, written } = settledSql(options.asOf ?? null);
  const rows = await tx
    .select({
      id: arItem.id,
      businessDate: arItem.businessDate,
      dueDate: arItem.dueDate,
      description: arItem.description,
      folioId: arItem.folioId,
      amountMinor: arItem.amountMinor,
      openMinor: sql<string>`(${arItem.amountMinor} - ${allocated} - ${written})::text`,
    })
    .from(arItem)
    .where(and(
      eq(arItem.orgId, scope.orgId),
      eq(arItem.propertyId, scope.propertyId),
      eq(arItem.companyAccountId, companyAccountId),
      options.asOf ? lte(arItem.businessDate, options.asOf) : undefined,
    ))
    .orderBy(asc(arItem.businessDate), asc(arItem.createdAt), asc(arItem.id));
  const items = rows.map(row => ({ ...row, openMinor: BigInt(row.openMinor) }));
  return options.openOnly ? items.filter(item => item.openMinor > 0n) : items;
}

/** What an account owes now: Σ open over its items. */
async function openBalance(tx: DbExecutor, scope: Scope, companyAccountId: string): Promise<bigint> {
  return (await itemsOf(tx, scope, companyAccountId)).reduce((sum, item) => sum + item.openMinor, 0n);
}

const creditNote = alias(invoice, 'credit_note');

/** A window's invoices that stand (not credited), as printed: `2082/83-000123`. */
async function invoiceNumbersOf(tx: DbExecutor, scope: Scope, folioId: string) {
  const rows = await tx
    .select({ series: invoice.series, fiscalYear: invoice.fiscalYear, number: invoice.number })
    .from(invoice)
    .leftJoin(creditNote, eq(creditNote.refInvoiceId, invoice.id))
    .where(and(eq(invoice.orgId, scope.orgId), eq(invoice.propertyId, scope.propertyId), eq(invoice.folioId, folioId), eq(invoice.series, 'invoice'), isNull(creditNote.id)))
    .orderBy(asc(invoice.issuedAt));
  return rows.map(invoiceNumber);
}

/** The guest a stay's window belongs to (`Asha Gurung`), or null for a house account. */
async function stayGuestOf(tx: DbExecutor, scope: Scope, folioId: string) {
  const [row] = await tx
    .select({ name: sql<string>`trim(${guest.firstName} || ' ' || coalesce(${guest.lastName}, ''))` })
    .from(folio)
    .innerJoin(reservation, and(eq(reservation.orgId, folio.orgId), eq(reservation.id, folio.reservationId)))
    .innerJoin(guest, and(eq(guest.orgId, reservation.orgId), eq(guest.id, reservation.guestId)))
    .where(and(eq(folio.orgId, scope.orgId), eq(folio.propertyId, scope.propertyId), eq(folio.id, folioId)));
  return row?.name || null;
}

/**
 * Bills a window's balance to a company account (FR-23.3): what isn't invoiced yet is invoiced to the
 * company first, then one `transfer` posting of −balance moves it to the city ledger and one item records
 * what the account owes, due after its payment terms. Refused for nothing owed, a switched-off account, or
 * a balance over the account's credit limit.
 */
export async function transferToCityLedger(ctx: TenantContext, tx: DbExecutor, input: TransferToCityLedgerData, audit: Audit) {
  const companyId = input.companyAccountId;
  const account = await lockCompanyAccount(tx, ctx, companyId);
  if (!account.isActive) {
    throw field('companyAccountId', 'inactive', 'This company account is switched off.', 'CONFLICT');
  }
  const window = await lockFolio(tx, ctx, input.folioId, { allowClosed: true });
  // The invoice names the company: the window is billed to it from here on
  if (window.companyAccountId !== account.id || window.payeeName !== account.name || window.payeePan !== account.taxId) {
    await tx.update(folio).set({ companyAccountId: account.id, payeeType: 'company', payeeName: account.name, payeePan: account.taxId }).where(eq(folio.id, window.id));
  }
  const made = await invoiceWindow(ctx, tx, window.id, audit);
  const balance = await balanceOf(tx, ctx, [window.id]);
  if (balance <= 0n) {
    throw field('folioId', 'nothing_owed', 'This window owes nothing to bill to the account.', 'CONFLICT');
  }
  const open = await openBalance(tx, ctx, account.id);
  if (account.creditLimitMinor !== null && open + balance > account.creditLimitMinor) {
    throw field('companyAccountId', 'over_credit_limit', `That is over ${account.name}'s credit limit.`, 'CONFLICT', availableUnder(account.creditLimitMinor, open, ctx.currency));
  }
  const itemId = crypto.randomUUID();
  const postingId = await postCityLedgerTransfer(tx, ctx, { folioId: window.id, amountMinor: balance, accountName: account.name, itemId });
  const numbers = await invoiceNumbersOf(tx, ctx, window.id);
  // Whose stay it was, read from the reservation: the window's payee is the company by now
  const description = [await stayGuestOf(tx, ctx, window.id), ...numbers].filter(Boolean).join(' · ') || account.name;
  await tx.insert(arItem).values({
    id: itemId,
    orgId: ctx.orgId,
    propertyId: ctx.propertyId,
    companyAccountId: account.id,
    folioId: window.id,
    postingId,
    amountMinor: balance,
    currency: ctx.currency,
    businessDate: ctx.businessDate,
    dueDate: addDays(ctx.businessDate, account.paymentTermsDays),
    description: description.slice(0, 300),
    createdBy: ctx.userId,
  });
  await audit({ action: 'city_ledger.transfer', entityType: 'company_account', entityId: account.id, after: { itemId, folioId: window.id, amount: toDecimalString(balance, ctx.currency), invoices: numbers } });
  return { itemId, amountMinor: balance.toString(), invoices: numbers, invoiced: made?.number ?? null };
}

/**
 * At check-out (FR-8.4): bills every window of the reservation that is linked to a company account and
 * owes something to that account, so check-out finds those windows settled. Needs `city_ledger.transfer`.
 */
export async function billLinkedWindows(ctx: TenantContext, tx: DbExecutor, reservationId: string, audit: Audit) {
  const windows = await tx
    .select({ id: folio.id, companyAccountId: folio.companyAccountId })
    .from(folio)
    .where(and(eq(folio.orgId, ctx.orgId), eq(folio.propertyId, ctx.propertyId), eq(folio.reservationId, reservationId), isNotNull(folio.companyAccountId)))
    .orderBy(asc(folio.windowNo));
  const billed = [];
  for (const window of windows) {
    // The balance counts every posting, invoiced or not: transferToCityLedger invoices the rest first
    if ((await balanceOf(tx, ctx, [window.id])) <= 0n) {
      continue;
    }
    if (!can(ctx, 'city_ledger.transfer')) {
      throw field('cityLedger', 'forbidden', 'You can\'t bill a window to a company account.', 'FORBIDDEN');
    }
    billed.push(await transferToCityLedger(ctx, tx, { folioId: window.id, companyAccountId: window.companyAccountId! }, audit));
  }
  return billed;
}

function minorOf(amount: string, currency: string, name: string) {
  try {
    return toMinor(amount, currency);
  } catch {
    throw field(name, 'decimals', `${currency} has ${minorDigits(currency)} decimal places.`);
  }
}

async function cityLedgerAccount(tx: DbExecutor, scope: Scope) {
  const roles = await roleAccounts(tx, scope);
  const city = roles.get('city_ledger');
  if (!city) {
    throw new DomainError('CONFLICT', 'The chart of accounts has no city ledger account.', { fieldErrors: { accounts: ['not_set_up'] } });
  }
  return { roles, city };
}

/**
 * Records money a company paid (FR-23.3): allocated to the items given, or else oldest first, never more
 * than the account owes. One journal entry at once: Dr the method's account, Cr City ledger.
 */
export async function recordArPayment(ctx: TenantContext, tx: DbExecutor, input: RecordArPaymentData, audit: Audit) {
  const company = await lockCompanyAccount(tx, ctx, input.companyAccountId);
  if (input.method === 'bank' && !input.reference) {
    throw field('reference', 'required', 'Enter the bank transfer reference.');
  }
  const amountMinor = minorOf(input.amount, ctx.currency, 'amount');
  const open = await itemsOf(tx, ctx, company.id, { openOnly: true });
  const owed = open.reduce((sum, item) => sum + item.openMinor, 0n);
  if (amountMinor > owed) {
    throw field('amount', 'over_balance', 'That is more than the account owes.', 'VALIDATION_ERROR', toDecimalString(owed, ctx.currency));
  }
  let allocations: Array<{ itemId: string; amountMinor: bigint }>;
  if (input.allocations) {
    const byId = new Map(open.map(item => [item.id, item]));
    allocations = input.allocations.map(a => ({ itemId: a.itemId, amountMinor: minorOf(a.amount, ctx.currency, 'allocations') }));
    const ids = new Set<string>();
    for (const a of allocations) {
      const item = byId.get(a.itemId);
      if (!item || ids.has(a.itemId)) {
        throw field('allocations', 'not_open', 'Allocate to this account\'s open items, each once.');
      }
      if (a.amountMinor > item.openMinor) {
        throw field('allocations', 'over_item', 'That is more than the item still owes.');
      }
      ids.add(a.itemId);
    }
    if (allocations.reduce((sum, a) => sum + a.amountMinor, 0n) !== amountMinor) {
      throw field('allocations', 'sum', 'The allocations must add up to the payment.');
    }
  } else {
    allocations = allocateOldestFirst(open, amountMinor);
  }
  const { roles, city } = await cityLedgerAccount(tx, ctx);
  const cash = roles.get(METHOD_ACCOUNT_ROLE[input.method]);
  if (!cash) {
    throw new DomainError('CONFLICT', 'The chart of accounts has no account for this payment method.', { fieldErrors: { accounts: ['unmapped', input.method] } });
  }
  const entryId = await postJournalEntry(tx, ctx, {
    businessDate: ctx.businessDate,
    source: 'city_ledger',
    memo: `City ledger payment · ${company.name}`,
    createdBy: ctx.userId,
    lines: [{ accountId: cash, debitMinor: amountMinor, creditMinor: 0n }, { accountId: city, debitMinor: 0n, creditMinor: amountMinor }],
  });
  const [paid] = await tx
    .insert(arPayment)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, companyAccountId: company.id, method: input.method, amountMinor, currency: ctx.currency, reference: input.reference, businessDate: ctx.businessDate, journalEntryId: entryId, createdBy: ctx.userId })
    .returning({ id: arPayment.id });
  await tx.insert(arAllocation).values(allocations.map(a => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, paymentId: paid!.id, itemId: a.itemId, amountMinor: a.amountMinor })));
  await audit({
    action: 'city_ledger.payment',
    entityType: 'company_account',
    entityId: company.id,
    after: { paymentId: paid!.id, method: input.method, amount: toDecimalString(amountMinor, ctx.currency), reference: input.reference, allocations: allocations.map(a => ({ itemId: a.itemId, amount: toDecimalString(a.amountMinor, ctx.currency) })) },
  });
  return { id: paid!.id, amountMinor: amountMinor.toString(), allocated: allocations.length };
}

/**
 * Writes off part or all of an item (FR-23.3): what won't be collected, charged to an active expense
 * account (bad debts, an OTA's commission). One journal entry at once: Dr that account, Cr City ledger.
 */
export async function writeOff(ctx: TenantContext, tx: DbExecutor, input: WriteOffData, audit: Audit) {
  const [target] = await tx
    .select({ companyAccountId: arItem.companyAccountId })
    .from(arItem)
    .where(and(eq(arItem.orgId, ctx.orgId), eq(arItem.propertyId, ctx.propertyId), eq(arItem.id, input.itemId)));
  if (!target) {
    throw field('itemId', 'not_found', 'There is no such item at this property.', 'NOT_FOUND');
  }
  const company = await lockCompanyAccount(tx, ctx, target.companyAccountId);
  const item = (await itemsOf(tx, ctx, company.id)).find(i => i.id === input.itemId)!;
  const amountMinor = minorOf(input.amount, ctx.currency, 'amount');
  if (amountMinor > item.openMinor) {
    throw field('amount', 'over_item', 'That is more than the item still owes.', 'VALIDATION_ERROR', toDecimalString(item.openMinor, ctx.currency));
  }
  const [expense] = await tx
    .select({ id: account.id, type: account.type, isActive: account.isActive, name: account.name })
    .from(account)
    .where(and(eq(account.orgId, ctx.orgId), eq(account.propertyId, ctx.propertyId), eq(account.id, input.accountId)));
  if (!expense || expense.type !== 'expense' || !expense.isActive) {
    throw field('accountId', 'not_expense', 'Write off to an active expense account.');
  }
  const { city } = await cityLedgerAccount(tx, ctx);
  const entryId = await postJournalEntry(tx, ctx, {
    businessDate: ctx.businessDate,
    source: 'city_ledger',
    memo: `City ledger write-off · ${company.name}`,
    createdBy: ctx.userId,
    lines: [{ accountId: expense.id, debitMinor: amountMinor, creditMinor: 0n }, { accountId: city, debitMinor: 0n, creditMinor: amountMinor }],
  });
  const [written] = await tx
    .insert(arWriteOff)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, itemId: item.id, accountId: expense.id, amountMinor, reason: input.reason, businessDate: ctx.businessDate, journalEntryId: entryId, createdBy: ctx.userId })
    .returning({ id: arWriteOff.id });
  await audit({ action: 'city_ledger.write_off', entityType: 'company_account', entityId: company.id, after: { writeOffId: written!.id, itemId: item.id, account: expense.name, amount: toDecimalString(amountMinor, ctx.currency), reason: input.reason } });
  return { id: written!.id, amountMinor: amountMinor.toString() };
}

/** Queues a statement to the account's statement address (the `city_ledger.statement` job sends it). */
export async function sendStatement(ctx: TenantContext, tx: DbExecutor, input: SendStatementData, audit: Audit) {
  const company = await lockCompanyAccount(tx, ctx, input.companyAccountId);
  if (!company.email) {
    throw field('email', 'missing', 'Add the account\'s statement email first.', 'CONFLICT');
  }
  const requestId = crypto.randomUUID();
  await emit(tx, 'city_ledger.statement', { propertyId: ctx.propertyId, companyAccountId: company.id, asOf: ctx.businessDate, requestId });
  await audit({ action: 'city_ledger.statement.send', entityType: 'company_account', entityId: company.id, after: { to: company.email, asOf: ctx.businessDate, requestId } });
  return { requestId, to: company.email };
}

/** Accounts with what each owes now, for the list and the reports. */
export async function balancesByAccount(tx: DbExecutor, scope: Scope, ids: string[]) {
  if (ids.length === 0) {
    return new Map<string, bigint>();
  }
  const { allocated, written } = settledSql(null);
  const rows = await tx
    .select({ id: arItem.companyAccountId, open: sql<string>`coalesce(sum(${arItem.amountMinor} - ${allocated} - ${written}), 0)::text` })
    .from(arItem)
    .where(and(eq(arItem.orgId, scope.orgId), eq(arItem.propertyId, scope.propertyId), inArray(arItem.companyAccountId, ids)))
    .groupBy(arItem.companyAccountId);
  return new Map(rows.map(row => [row.id, BigInt(row.open)]));
}

/**
 * The aging report (Unit 11.3): per company account, what was open on `asOf` by age bucket (items billed
 * by then, less what was paid or written off by then). Accounts that owed nothing then are left out.
 */
export async function agingByAccount(tx: DbExecutor, scope: Scope, asOf: string) {
  const { allocated, written } = settledSql(asOf);
  const rows = await tx
    .select({
      accountId: companyAccount.id,
      name: companyAccount.name,
      kind: companyAccount.kind,
      creditLimitMinor: companyAccount.creditLimitMinor,
      businessDate: arItem.businessDate,
      openMinor: sql<string>`(${arItem.amountMinor} - ${allocated} - ${written})::text`,
    })
    .from(arItem)
    .innerJoin(companyAccount, eq(companyAccount.id, arItem.companyAccountId))
    .where(and(eq(arItem.orgId, scope.orgId), eq(arItem.propertyId, scope.propertyId), lte(arItem.businessDate, asOf)))
    .orderBy(asc(companyAccount.name), asc(arItem.businessDate));
  const accounts = new Map<string, { name: string; kind: 'company' | 'ota'; creditLimitMinor: bigint | null; items: Array<{ businessDate: string; openMinor: bigint }> }>();
  for (const row of rows) {
    const entry = accounts.get(row.accountId) ?? { name: row.name, kind: row.kind, creditLimitMinor: row.creditLimitMinor, items: [] };
    entry.items.push({ businessDate: row.businessDate, openMinor: BigInt(row.openMinor) });
    accounts.set(row.accountId, entry);
  }
  return [...accounts.values()]
    .map(entry => ({ name: entry.name, kind: entry.kind, creditLimitMinor: entry.creditLimitMinor, aging: agingOf(entry.items, asOf) }))
    .filter(entry => entry.aging.total !== 0n);
}
