import type { CountStockData, IssueStockData, OpeningStockData, ReturnStockData, StockDepartment, StockMovementKind, TransferStockData, WasteStockData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, desc, eq, gt, inArray, sql } from 'drizzle-orm';
import { postJournalEntry } from '@/features/accounting';
import { expenseCategory } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { divRoundHalfUp, minorDigits, toDecimalString, toMinor } from '@/utils/money';
import { fromMilli, lineAmount, toMilli, valueOut } from '@/utils/quantity';
import { stockBalance, stockCount, stockCountLine, stockItem, stockMovement, store } from '../schema';
import { nettedLines, storesAccounts } from './accounts';
import 'server-only';

// Stock movements (Unit 15.4, ADR-043, FR-28.4). Every change to a balance goes through here: the balances
// an operation touches are locked first, in store and item order (so two operations never wait on each other
// crosswise), what leaves is valued at moving average cost on a copy of them, the journal entry is posted,
// then each movement updates its balance and is written with the balance after it. The balance CHECK is the
// last guard against negative stock; the service refuses first and says how much there is.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };
type Balance = { quantityMilli: bigint; valueMinor: bigint };

const field = (name: string, reason: string, message: string, code: 'VALIDATION_ERROR' | 'CONFLICT' | 'NOT_FOUND' = 'VALIDATION_ERROR', ...detail: string[]) =>
  new DomainError(code, message, { fieldErrors: { [name]: [reason, ...detail] } });

const key = (storeId: string, itemId: string) => `${storeId}:${itemId}`;

async function activeStore(tx: DbExecutor, scope: Scope, id: string, name: string) {
  const [row] = await tx
    .select({ id: store.id, name: store.name, isActive: store.isActive })
    .from(store)
    .where(and(eq(store.orgId, scope.orgId), eq(store.propertyId, scope.propertyId), eq(store.id, id)));
  if (!row?.isActive) {
    throw field(name, 'not_found', 'Choose an active store.', row ? 'CONFLICT' : 'NOT_FOUND');
  }
  return row;
}

type Item = { id: string; name: string; unit: string; isActive: boolean; accountId: string };

/** The items of a list of lines, with the account their use is charged to; refuses one this property doesn't have. */
async function itemsOf(tx: DbExecutor, scope: Scope, lines: ReadonlyArray<{ itemId: string }>, options: { active?: boolean } = {}) {
  const ids = [...new Set(lines.map(line => line.itemId))];
  const rows = await tx
    .select({ id: stockItem.id, name: stockItem.name, unit: stockItem.unit, isActive: stockItem.isActive, accountId: expenseCategory.accountId })
    .from(stockItem)
    .innerJoin(expenseCategory, eq(expenseCategory.id, stockItem.expenseCategoryId))
    .where(and(eq(stockItem.orgId, scope.orgId), eq(stockItem.propertyId, scope.propertyId), inArray(stockItem.id, ids)));
  const items = new Map<string, Item>(rows.map(row => [row.id, row]));
  lines.forEach((line, index) => {
    const item = items.get(line.itemId);
    if (!item) {
      throw field(`lines.${index}.itemId`, 'not_found', 'There is no such item at this property.', 'NOT_FOUND');
    }
    if (options.active && !item.isActive) {
      throw field(`lines.${index}.itemId`, 'inactive', `${item.name} is switched off.`, 'CONFLICT');
    }
  });
  return items;
}

/** Locks the balances of (store, item) pairs in key order, creating empty ones; returns copies to value against. */
async function lockAll(tx: DbExecutor, scope: Scope, pairs: ReadonlyArray<{ storeId: string; itemId: string }>) {
  const unique = [...new Map(pairs.map(pair => [key(pair.storeId, pair.itemId), pair])).entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const balances = new Map<string, Balance>();
  for (const [k, pair] of unique) {
    await tx.insert(stockBalance).values({ orgId: scope.orgId, propertyId: scope.propertyId, storeId: pair.storeId, itemId: pair.itemId }).onConflictDoNothing();
    const [row] = await tx
      .select({ quantityMilli: stockBalance.quantityMilli, valueMinor: stockBalance.valueMinor })
      .from(stockBalance)
      .where(and(eq(stockBalance.orgId, scope.orgId), eq(stockBalance.storeId, pair.storeId), eq(stockBalance.itemId, pair.itemId)))
      .for('update');
    balances.set(k, row!);
  }
  return balances;
}

/**
 * Values `quantityMilli` leaving one balance and takes it off the copy; refuses more than the store holds,
 * naming the line and what there is.
 */
function takeFrom(balances: Map<string, Balance>, storeId: string, item: Item, quantityMilli: bigint, name: string, storeName: string) {
  const balance = balances.get(key(storeId, item.id))!;
  if (quantityMilli > balance.quantityMilli) {
    const held = fromMilli(balance.quantityMilli);
    throw field(name, 'over_balance', `${storeName} holds only ${held} ${item.unit} of ${item.name}.`, 'CONFLICT', held);
  }
  const valueMinor = valueOut(balance, quantityMilli);
  balances.set(key(storeId, item.id), { quantityMilli: balance.quantityMilli - quantityMilli, valueMinor: balance.valueMinor - valueMinor });
  return valueMinor;
}

function putInto(balances: Map<string, Balance>, storeId: string, itemId: string, quantityMilli: bigint, valueMinor: bigint) {
  const balance = balances.get(key(storeId, itemId))!;
  balances.set(key(storeId, itemId), { quantityMilli: balance.quantityMilli + quantityMilli, valueMinor: balance.valueMinor + valueMinor });
}

type Move = {
  storeId: string;
  itemId: string;
  kind: StockMovementKind;
  /** Signed: in positive, out negative; the value the same way. */
  quantityMilli: bigint;
  valueMinor: bigint;
  department?: StockDepartment | null;
  reason?: string | null;
  transferId?: string | null;
  countId?: string | null;
  billId?: string | null;
  journalEntryId?: string | null;
  requisitionId?: string | null;
};

/** Applies one movement to its (already locked) balance and writes it with the balance after it. */
async function writeMove(tx: DbExecutor, ctx: TenantContext, move: Move) {
  const [balance] = await tx
    .select({ quantityMilli: stockBalance.quantityMilli, valueMinor: stockBalance.valueMinor })
    .from(stockBalance)
    .where(and(eq(stockBalance.orgId, ctx.orgId), eq(stockBalance.storeId, move.storeId), eq(stockBalance.itemId, move.itemId)))
    .for('update');
  const quantityMilli = balance!.quantityMilli + move.quantityMilli;
  const valueMinor = balance!.valueMinor + move.valueMinor;
  await tx
    .update(stockBalance)
    .set({ quantityMilli, valueMinor })
    .where(and(eq(stockBalance.orgId, ctx.orgId), eq(stockBalance.storeId, move.storeId), eq(stockBalance.itemId, move.itemId)));
  await tx.insert(stockMovement).values({
    orgId: ctx.orgId,
    propertyId: ctx.propertyId,
    storeId: move.storeId,
    itemId: move.itemId,
    kind: move.kind,
    quantityMilli: move.quantityMilli,
    valueMinor: move.valueMinor,
    balanceQuantityMilli: quantityMilli,
    balanceValueMinor: valueMinor,
    currency: ctx.currency,
    department: move.department ?? null,
    reason: move.reason ?? null,
    transferId: move.transferId ?? null,
    countId: move.countId ?? null,
    billId: move.billId ?? null,
    journalEntryId: move.journalEntryId ?? null,
    requisitionId: move.requisitionId ?? null,
    businessDate: ctx.businessDate,
    createdBy: ctx.userId,
  });
}

async function journal(tx: DbExecutor, ctx: TenantContext, memo: string, pairs: Parameters<typeof nettedLines>[0]) {
  const lines = nettedLines(pairs);
  return lines.length === 0 ? null : postJournalEntry(tx, ctx, { businessDate: ctx.businessDate, source: 'stores', memo, createdBy: ctx.userId, lines });
}

const logged = (items: Map<string, Item>, currency: string, lines: ReadonlyArray<{ itemId: string; quantityMilli: bigint; valueMinor: bigint }>) =>
  lines.map(line => ({ item: items.get(line.itemId)!.name, quantity: fromMilli(line.quantityMilli), value: toDecimalString(line.valueMinor, currency) }));

/**
 * Takes a list of lines out of one store at average cost: the shared half of issues and waste. A line's
 * `index` names it in a refusal when the list was filtered from a longer one.
 */
async function takeLines(tx: DbExecutor, ctx: TenantContext, storeId: string, lines: ReadonlyArray<{ itemId: string; quantity: string; index?: number }>) {
  const from = await activeStore(tx, ctx, storeId, 'storeId');
  const items = await itemsOf(tx, ctx, lines);
  const balances = await lockAll(tx, ctx, lines.map(line => ({ storeId, itemId: line.itemId })));
  const out = lines.map((line, index) => {
    const quantityMilli = toMilli(line.quantity);
    return { itemId: line.itemId, quantityMilli, valueMinor: takeFrom(balances, storeId, items.get(line.itemId)!, quantityMilli, `lines.${line.index ?? index}.quantity`, from.name) };
  });
  return { from, items, out };
}

/**
 * Issues lines from a store to a department at average cost, journaled Dr each item's expense account, Cr
 * Inventory: the shared half of a plain issue and a requisition's (which names itself on the movements).
 */
export async function issueLines(ctx: TenantContext, tx: DbExecutor, input: { storeId: string; department: StockDepartment; note: string | null; requisitionId?: string; lines: ReadonlyArray<{ itemId: string; quantity: string; index?: number }> }) {
  const { from, items, out } = await takeLines(tx, ctx, input.storeId, input.lines);
  const { inventory } = await storesAccounts(tx, ctx);
  const journalEntryId = await journal(tx, ctx, `Issue to ${input.department} · ${from.name}`, out.map(line => ({ debit: items.get(line.itemId)!.accountId, credit: inventory, amountMinor: line.valueMinor })));
  for (const line of out) {
    await writeMove(tx, ctx, { storeId: from.id, itemId: line.itemId, kind: 'issue', quantityMilli: -line.quantityMilli, valueMinor: -line.valueMinor, department: input.department, reason: input.note, journalEntryId, requisitionId: input.requisitionId ?? null });
  }
  const valueMinor = out.reduce((sum, line) => sum + line.valueMinor, 0n);
  return { from, valueMinor, out, logged: logged(items, ctx.currency, out) };
}

/**
 * Issues stock to a department (FR-28.4) at average cost. One journal entry: Dr each item's expense account,
 * Cr Inventory.
 */
export async function issueStock(ctx: TenantContext, tx: DbExecutor, input: IssueStockData, audit: Audit) {
  const issued = await issueLines(ctx, tx, input);
  await audit({ action: 'stores.issue', entityType: 'store', entityId: issued.from.id, after: { department: input.department, note: input.note, value: toDecimalString(issued.valueMinor, ctx.currency), lines: issued.logged } });
  return { valueMinor: issued.valueMinor.toString(), lines: issued.out.length };
}

/**
 * Stock a department gives back unused (FR-28.4): no more than it took from this store, net of what it has
 * given back before, and at the cost it left at (the average of those net issues; the last unit back takes
 * whatever value is left), so returning everything reverses the issues exactly. One journal entry: Dr
 * Inventory, Cr each item's expense account. The balance lock taken first also serializes two returns.
 */
export async function returnStock(ctx: TenantContext, tx: DbExecutor, input: ReturnStockData, audit: Audit) {
  const into = await activeStore(tx, ctx, input.storeId, 'storeId');
  const items = await itemsOf(tx, ctx, input.lines);
  await lockAll(tx, ctx, input.lines.map(line => ({ storeId: into.id, itemId: line.itemId })));
  const issued = await tx
    .select({
      itemId: stockMovement.itemId,
      quantityMilli: sql<string>`(-sum(${stockMovement.quantityMilli}))::text`,
      valueMinor: sql<string>`(-sum(${stockMovement.valueMinor}))::text`,
    })
    .from(stockMovement)
    .where(and(
      eq(stockMovement.orgId, ctx.orgId),
      eq(stockMovement.propertyId, ctx.propertyId),
      eq(stockMovement.storeId, into.id),
      eq(stockMovement.department, input.department),
      inArray(stockMovement.kind, ['issue', 'issue_return']),
      inArray(stockMovement.itemId, input.lines.map(line => line.itemId)),
    ))
    .groupBy(stockMovement.itemId);
  const net = new Map(issued.map(row => [row.itemId, { quantityMilli: BigInt(row.quantityMilli), valueMinor: BigInt(row.valueMinor) }]));
  const back = input.lines.map((line, index) => {
    const item = items.get(line.itemId)!;
    const quantityMilli = toMilli(line.quantity);
    const out = net.get(line.itemId) ?? { quantityMilli: 0n, valueMinor: 0n };
    if (out.quantityMilli <= 0n) {
      throw field(`lines.${index}.quantity`, 'not_issued', `${item.name} wasn't issued to ${input.department} from ${into.name}.`, 'CONFLICT');
    }
    if (quantityMilli > out.quantityMilli) {
      const returnable = fromMilli(out.quantityMilli);
      throw field(`lines.${index}.quantity`, 'over_returnable', `Only ${returnable} ${item.unit} of ${item.name} can come back to ${into.name}.`, 'CONFLICT', returnable);
    }
    const valueMinor = quantityMilli === out.quantityMilli ? out.valueMinor : divRoundHalfUp(out.valueMinor * quantityMilli, out.quantityMilli);
    return { itemId: line.itemId, quantityMilli, valueMinor };
  });
  const { inventory } = await storesAccounts(tx, ctx);
  const journalEntryId = await journal(tx, ctx, `Return from ${input.department} · ${into.name}`, back.map(line => ({ debit: inventory, credit: items.get(line.itemId)!.accountId, amountMinor: line.valueMinor })));
  for (const line of back) {
    await writeMove(tx, ctx, { storeId: into.id, itemId: line.itemId, kind: 'issue_return', quantityMilli: line.quantityMilli, valueMinor: line.valueMinor, department: input.department, reason: input.note, journalEntryId });
  }
  const valueMinor = back.reduce((sum, line) => sum + line.valueMinor, 0n);
  await audit({ action: 'stores.issue_return', entityType: 'store', entityId: into.id, after: { department: input.department, note: input.note, value: toDecimalString(valueMinor, ctx.currency), lines: logged(items, ctx.currency, back) } });
  return { valueMinor: valueMinor.toString(), lines: back.length };
}

/** Writes stock off with a reason (spoiled, broken, expired), journaled like an issue. */
export async function wasteStock(ctx: TenantContext, tx: DbExecutor, input: WasteStockData, audit: Audit) {
  const { from, items, out } = await takeLines(tx, ctx, input.storeId, input.lines);
  const { inventory } = await storesAccounts(tx, ctx);
  const journalEntryId = await journal(tx, ctx, `Waste · ${from.name}`, out.map(line => ({ debit: items.get(line.itemId)!.accountId, credit: inventory, amountMinor: line.valueMinor })));
  for (const line of out) {
    await writeMove(tx, ctx, { storeId: from.id, itemId: line.itemId, kind: 'waste', quantityMilli: -line.quantityMilli, valueMinor: -line.valueMinor, reason: input.reason, journalEntryId });
  }
  const valueMinor = out.reduce((sum, line) => sum + line.valueMinor, 0n);
  await audit({ action: 'stores.waste', entityType: 'store', entityId: from.id, after: { reason: input.reason, value: toDecimalString(valueMinor, ctx.currency), lines: logged(items, ctx.currency, out) } });
  return { valueMinor: valueMinor.toString(), lines: out.length };
}

/** Moves stock between two stores at its average cost. Inventory doesn't change, so nothing is journaled. */
export async function transferStock(ctx: TenantContext, tx: DbExecutor, input: TransferStockData, audit: Audit) {
  const from = await activeStore(tx, ctx, input.fromStoreId, 'fromStoreId');
  const to = await activeStore(tx, ctx, input.toStoreId, 'toStoreId');
  const items = await itemsOf(tx, ctx, input.lines);
  const balances = await lockAll(tx, ctx, input.lines.flatMap(line => [{ storeId: from.id, itemId: line.itemId }, { storeId: to.id, itemId: line.itemId }]));
  const out = input.lines.map((line, index) => {
    const quantityMilli = toMilli(line.quantity);
    const valueMinor = takeFrom(balances, from.id, items.get(line.itemId)!, quantityMilli, `lines.${index}.quantity`, from.name);
    putInto(balances, to.id, line.itemId, quantityMilli, valueMinor);
    return { itemId: line.itemId, quantityMilli, valueMinor };
  });
  const transferId = crypto.randomUUID();
  for (const line of out) {
    await writeMove(tx, ctx, { storeId: from.id, itemId: line.itemId, kind: 'transfer_out', quantityMilli: -line.quantityMilli, valueMinor: -line.valueMinor, reason: input.note, transferId });
    await writeMove(tx, ctx, { storeId: to.id, itemId: line.itemId, kind: 'transfer_in', quantityMilli: line.quantityMilli, valueMinor: line.valueMinor, reason: input.note, transferId });
  }
  await audit({ action: 'stores.transfer', entityType: 'store', entityId: from.id, after: { toStoreId: to.id, note: input.note, lines: logged(items, ctx.currency, out) } });
  return { transferId, lines: out.length };
}

/**
 * Stock there without a vendor's bill (what a store held before StayFlo, stock found or given), at the unit
 * cost given. One journal entry: Dr Inventory, Cr Owner's equity.
 */
export async function receiveOpeningStock(ctx: TenantContext, tx: DbExecutor, input: OpeningStockData, audit: Audit) {
  const at = await activeStore(tx, ctx, input.storeId, 'storeId');
  const items = await itemsOf(tx, ctx, input.lines, { active: true });
  const lines = input.lines.map((line, index) => {
    let unitCostMinor: bigint;
    try {
      unitCostMinor = toMinor(line.unitCost, ctx.currency);
    } catch {
      throw field(`lines.${index}.unitCost`, 'decimals', `${ctx.currency} has ${minorDigits(ctx.currency)} decimal places.`);
    }
    const quantityMilli = toMilli(line.quantity);
    return { itemId: line.itemId, quantityMilli, valueMinor: lineAmount(quantityMilli, unitCostMinor) };
  });
  const valueMinor = lines.reduce((sum, line) => sum + line.valueMinor, 0n);
  const { inventory, equity } = await storesAccounts(tx, ctx);
  if (valueMinor > 0n && !equity) {
    throw new DomainError('CONFLICT', 'The chart of accounts has no active owner\'s equity account 3000.', { fieldErrors: { accounts: ['not_set_up', '3000'] } });
  }
  await lockAll(tx, ctx, lines.map(line => ({ storeId: at.id, itemId: line.itemId })));
  const journalEntryId = await journal(tx, ctx, `Opening stock · ${at.name}`, [{ debit: inventory, credit: equity ?? inventory, amountMinor: valueMinor }]);
  for (const line of lines) {
    await writeMove(tx, ctx, { storeId: at.id, itemId: line.itemId, kind: 'opening', quantityMilli: line.quantityMilli, valueMinor: line.valueMinor, reason: input.note, journalEntryId });
  }
  await audit({ action: 'stores.opening', entityType: 'store', entityId: at.id, after: { note: input.note, value: toDecimalString(valueMinor, ctx.currency), lines: logged(items, ctx.currency, lines) } });
  return { valueMinor: valueMinor.toString(), lines: lines.length };
}

/** What one unit of an item last cost coming in (a receipt or opening stock), for stock found where none was. */
async function lastUnitCost(tx: DbExecutor, scope: Scope, itemId: string): Promise<bigint> {
  const [last] = await tx
    .select({ quantityMilli: stockMovement.quantityMilli, valueMinor: stockMovement.valueMinor })
    .from(stockMovement)
    .where(and(eq(stockMovement.orgId, scope.orgId), eq(stockMovement.propertyId, scope.propertyId), eq(stockMovement.itemId, itemId), inArray(stockMovement.kind, ['receipt', 'opening']), gt(stockMovement.quantityMilli, 0n)))
    .orderBy(desc(stockMovement.createdAt))
    .limit(1);
  return last ? divRoundHalfUp(last.valueMinor * 1000n, last.quantityMilli) : 0n;
}

/**
 * Records a count of one store (FR-28.4): each counted item's difference from its balance is an adjustment,
 * valued at average cost (stock found where there was none at the item's last cost in) and journaled between
 * Inventory and the item's expense account, with the count's reason, required when anything differs.
 */
export async function countStock(ctx: TenantContext, tx: DbExecutor, input: CountStockData, audit: Audit) {
  const at = await activeStore(tx, ctx, input.storeId, 'storeId');
  const items = await itemsOf(tx, ctx, input.lines);
  const balances = await lockAll(tx, ctx, input.lines.map(line => ({ storeId: at.id, itemId: line.itemId })));
  const lines = [];
  for (const line of input.lines) {
    const balance = balances.get(key(at.id, line.itemId))!;
    const countedMilli = toMilli(line.counted);
    const differenceMilli = countedMilli - balance.quantityMilli;
    let valueMinor = 0n;
    if (differenceMilli < 0n) {
      valueMinor = -valueOut(balance, -differenceMilli);
    } else if (differenceMilli > 0n) {
      valueMinor = balance.quantityMilli > 0n
        ? divRoundHalfUp(balance.valueMinor * differenceMilli, balance.quantityMilli)
        : lineAmount(differenceMilli, await lastUnitCost(tx, ctx, line.itemId));
    }
    lines.push({ itemId: line.itemId, expectedMilli: balance.quantityMilli, countedMilli, differenceMilli, valueMinor });
  }
  const differing = lines.filter(line => line.differenceMilli !== 0n);
  if (differing.length > 0 && !input.reason) {
    throw field('reason', 'required', 'Say why the count differs from the stock.', 'VALIDATION_ERROR', String(differing.length));
  }
  const { inventory } = await storesAccounts(tx, ctx);
  const journalEntryId = await journal(tx, ctx, `Stock count · ${at.name}`, differing.map((line) => {
    const accountId = items.get(line.itemId)!.accountId;
    return line.valueMinor >= 0n
      ? { debit: inventory, credit: accountId, amountMinor: line.valueMinor }
      : { debit: accountId, credit: inventory, amountMinor: -line.valueMinor };
  }));
  const differenceMinor = lines.reduce((sum, line) => sum + line.valueMinor, 0n);
  const [count] = await tx
    .insert(stockCount)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, storeId: at.id, reason: input.reason, differenceMinor, currency: ctx.currency, businessDate: ctx.businessDate, journalEntryId, countedBy: ctx.userId })
    .returning({ id: stockCount.id });
  await tx.insert(stockCountLine).values(lines.map(line => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, countId: count!.id, itemId: line.itemId, expectedMilli: line.expectedMilli, countedMilli: line.countedMilli, valueMinor: line.valueMinor })));
  for (const line of differing) {
    await writeMove(tx, ctx, { storeId: at.id, itemId: line.itemId, kind: 'adjustment', quantityMilli: line.differenceMilli, valueMinor: line.valueMinor, reason: input.reason, countId: count!.id, journalEntryId });
  }
  await audit({
    action: 'stores.count',
    entityType: 'stock_count',
    entityId: count!.id,
    after: {
      storeId: at.id,
      counted: lines.length,
      reason: input.reason,
      difference: toDecimalString(differenceMinor, ctx.currency),
      differences: differing.map(line => ({ item: items.get(line.itemId)!.name, expected: fromMilli(line.expectedMilli), counted: fromMilli(line.countedMilli), value: toDecimalString(line.valueMinor, ctx.currency) })),
    },
  });
  return { id: count!.id, counted: lines.length, differences: differing.length, differenceMinor: differenceMinor.toString() };
}

/**
 * Checks a vendor's bill line receiving stock (Unit 15.4) before the bill is journaled: an active item and
 * store of this property.
 */
export async function checkStockLine(tx: DbExecutor, scope: Scope, line: { stockItemId: string; storeId: string }, index: number) {
  await activeStore(tx, scope, line.storeId, `lines.${index}.storeId`);
  const [item] = await tx
    .select({ isActive: stockItem.isActive })
    .from(stockItem)
    .where(and(eq(stockItem.orgId, scope.orgId), eq(stockItem.propertyId, scope.propertyId), eq(stockItem.id, line.stockItemId)));
  if (!item?.isActive) {
    throw field(`lines.${index}.stockItemId`, 'not_found', 'Choose an active stock item.', item ? 'CONFLICT' : 'NOT_FOUND');
  }
}

/**
 * Receives a bill's stock lines into their stores (FR-28.4): each raises quantity and value by the line's
 * amount before VAT. The bill's own journal entry already debited Inventory.
 */
export async function receiveOnBill(ctx: TenantContext, tx: DbExecutor, bill: { id: string; journalEntryId: string }, lines: ReadonlyArray<{ storeId: string; itemId: string; quantityMilli: bigint; valueMinor: bigint }>) {
  if (lines.length === 0) {
    return;
  }
  await lockAll(tx, ctx, lines);
  for (const line of lines) {
    await writeMove(tx, ctx, { storeId: line.storeId, itemId: line.itemId, kind: 'receipt', quantityMilli: line.quantityMilli, valueMinor: line.valueMinor, billId: bill.id, journalEntryId: bill.journalEntryId });
  }
}

/**
 * Takes a cancelled bill's stock back out of its stores (FR-28.4) at average cost, refused if a store no
 * longer holds what the bill brought in. The bill's reversal credits Inventory at what the bill cost, so any
 * difference from what the stock is worth now is journaled between Inventory and the item's expense account.
 */
export async function returnBillStock(ctx: TenantContext, tx: DbExecutor, bill: { id: string; billNumber: string }) {
  const receipts = await tx
    .select({ storeId: stockMovement.storeId, itemId: stockMovement.itemId, quantityMilli: stockMovement.quantityMilli, valueMinor: stockMovement.valueMinor, storeName: store.name })
    .from(stockMovement)
    .innerJoin(store, eq(store.id, stockMovement.storeId))
    .where(and(eq(stockMovement.orgId, ctx.orgId), eq(stockMovement.propertyId, ctx.propertyId), eq(stockMovement.billId, bill.id), eq(stockMovement.kind, 'receipt')))
    .orderBy(stockMovement.createdAt);
  if (receipts.length === 0) {
    return 0;
  }
  const items = await itemsOf(tx, ctx, receipts);
  const balances = await lockAll(tx, ctx, receipts);
  const out = receipts.map(receipt => ({ ...receipt, outMinor: takeFrom(balances, receipt.storeId, items.get(receipt.itemId)!, receipt.quantityMilli, 'billId', receipt.storeName) }));
  const { inventory } = await storesAccounts(tx, ctx);
  const journalEntryId = await journal(tx, ctx, `Bill ${bill.billNumber} cancelled · stock at today's cost`, out.map((line) => {
    const variance = line.valueMinor - line.outMinor;
    const accountId = items.get(line.itemId)!.accountId;
    return variance >= 0n ? { debit: inventory, credit: accountId, amountMinor: variance } : { debit: accountId, credit: inventory, amountMinor: -variance };
  }));
  for (const line of out) {
    await writeMove(tx, ctx, { storeId: line.storeId, itemId: line.itemId, kind: 'return', quantityMilli: -line.quantityMilli, valueMinor: -line.outMinor, billId: bill.id, journalEntryId });
  }
  return out.length;
}
