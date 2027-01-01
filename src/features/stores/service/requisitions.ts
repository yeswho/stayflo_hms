import type { CloseRequisitionData, IssueRequisitionData, RequestStockData, RequisitionStatus } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, inArray } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { toDecimalString } from '@/utils/money';
import { fromMilli, toMilli } from '@/utils/quantity';
import { stockItem, stockRequisition, stockRequisitionLine, store } from '../schema';
import { issueLines } from './movements';
import 'server-only';

// Kitchen requisitions (Unit 15.5, ADR-043, FR-28.5). The kitchen asks a store for stock; the storekeeper
// issues it in one go or in parts, each part an ordinary issue to the requisition's department that names
// it; what can't be given is closed with a reason. The requisition row is locked for each change, so two
// people issuing the same one queue, and its status always follows its lines.

type Audit = (entry: AuditEntry) => Promise<void>;

const field = (name: string, reason: string, message: string, code: 'VALIDATION_ERROR' | 'CONFLICT' | 'NOT_FOUND' = 'VALIDATION_ERROR', ...detail: string[]) =>
  new DomainError(code, message, { fieldErrors: { [name]: [reason, ...detail] } });

/** Asks a store for stock. The store must be active and the items active. */
export async function requestStock(ctx: TenantContext, tx: DbExecutor, input: RequestStockData, audit: Audit) {
  const [from] = await tx
    .select({ id: store.id, name: store.name, isActive: store.isActive })
    .from(store)
    .where(and(eq(store.orgId, ctx.orgId), eq(store.propertyId, ctx.propertyId), eq(store.id, input.storeId)));
  if (!from?.isActive) {
    throw field('storeId', 'not_found', 'Choose an active store.', from ? 'CONFLICT' : 'NOT_FOUND');
  }
  const items = await tx
    .select({ id: stockItem.id, name: stockItem.name, isActive: stockItem.isActive })
    .from(stockItem)
    .where(and(eq(stockItem.orgId, ctx.orgId), eq(stockItem.propertyId, ctx.propertyId), inArray(stockItem.id, input.lines.map(line => line.itemId))));
  const byId = new Map(items.map(item => [item.id, item]));
  input.lines.forEach((line, index) => {
    const item = byId.get(line.itemId);
    if (!item?.isActive) {
      throw field(`lines.${index}.itemId`, 'not_found', 'Choose an item in use.', item ? 'CONFLICT' : 'NOT_FOUND');
    }
  });
  const [row] = await tx
    .insert(stockRequisition)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, storeId: from.id, department: 'kitchen', note: input.note, businessDate: ctx.businessDate, requestedBy: ctx.userId })
    .returning({ id: stockRequisition.id });
  await tx.insert(stockRequisitionLine).values(input.lines.map((line, sort) => ({
    orgId: ctx.orgId,
    propertyId: ctx.propertyId,
    requisitionId: row!.id,
    itemId: line.itemId,
    requestedMilli: toMilli(line.quantity),
    sort,
  })));
  await audit({
    action: 'stores.requisition.create',
    entityType: 'stock_requisition',
    entityId: row!.id,
    after: { store: from.name, note: input.note, lines: input.lines.map(line => ({ item: byId.get(line.itemId)!.name, quantity: line.quantity })) },
  });
  return { id: row!.id };
}

/** The requisition, locked, with its lines; refuses one that is already issued or closed. */
async function lockOpen(tx: DbExecutor, ctx: TenantContext, id: string) {
  const [row] = await tx
    .select()
    .from(stockRequisition)
    .where(and(eq(stockRequisition.orgId, ctx.orgId), eq(stockRequisition.propertyId, ctx.propertyId), eq(stockRequisition.id, id)))
    .for('update');
  if (!row) {
    throw field('requisitionId', 'not_found', 'There is no such request.', 'NOT_FOUND');
  }
  if (row.status === 'issued' || row.status === 'closed') {
    throw field('requisitionId', row.status, row.status === 'issued' ? 'This request has been issued.' : 'This request has been closed.', 'CONFLICT');
  }
  const lines = await tx
    .select({ itemId: stockRequisitionLine.itemId, requestedMilli: stockRequisitionLine.requestedMilli, issuedMilli: stockRequisitionLine.issuedMilli, name: stockItem.name, unit: stockItem.unit })
    .from(stockRequisitionLine)
    .innerJoin(stockItem, eq(stockItem.id, stockRequisitionLine.itemId))
    .where(eq(stockRequisitionLine.requisitionId, row.id))
    .orderBy(stockRequisitionLine.sort);
  return { row, lines };
}

/**
 * Issues a requisition in full or in part: each line at most what is still to come, from the requisition's
 * store, to its department. Fully issued when every line is; otherwise part issued, and more can follow.
 */
export async function issueRequisition(ctx: TenantContext, tx: DbExecutor, input: IssueRequisitionData, audit: Audit) {
  const { row, lines } = await lockOpen(tx, ctx, input.requisitionId);
  const byItem = new Map(lines.map(line => [line.itemId, line]));
  const giving = input.lines.flatMap((line, index) => {
    const asked = byItem.get(line.itemId);
    if (!asked) {
      throw field(`lines.${index}.itemId`, 'not_found', 'This item isn\'t on the request.');
    }
    const quantityMilli = toMilli(line.quantity);
    const remaining = asked.requestedMilli - asked.issuedMilli;
    if (quantityMilli > remaining) {
      throw field(`lines.${index}.quantity`, 'over_remaining', `Only ${fromMilli(remaining)} ${asked.unit} of ${asked.name} is still to come.`, 'VALIDATION_ERROR', fromMilli(remaining));
    }
    return quantityMilli === 0n ? [] : [{ itemId: line.itemId, quantity: line.quantity, quantityMilli, index }];
  });
  const issued = await issueLines(ctx, tx, { storeId: row.storeId, department: row.department, note: row.note, requisitionId: row.id, lines: giving });
  for (const line of giving) {
    const asked = byItem.get(line.itemId)!;
    asked.issuedMilli += line.quantityMilli;
    await tx
      .update(stockRequisitionLine)
      .set({ issuedMilli: asked.issuedMilli })
      .where(and(eq(stockRequisitionLine.requisitionId, row.id), eq(stockRequisitionLine.itemId, line.itemId)));
  }
  const status: RequisitionStatus = lines.every(line => line.issuedMilli === line.requestedMilli) ? 'issued' : 'part_issued';
  await tx.update(stockRequisition).set({ status, lastIssuedAt: new Date() }).where(eq(stockRequisition.id, row.id));
  await audit({
    action: 'stores.requisition.issue',
    entityType: 'stock_requisition',
    entityId: row.id,
    before: { status: row.status },
    after: { status, value: toDecimalString(issued.valueMinor, ctx.currency), lines: issued.logged },
  });
  return { status, valueMinor: issued.valueMinor.toString() };
}

/**
 * Ends a requisition with a reason. The storekeeper closes one that can't be (fully) given; whoever asked
 * can withdraw their own before anything is issued (`own`).
 */
export async function closeRequisition(ctx: TenantContext, tx: DbExecutor, input: CloseRequisitionData, audit: Audit, mode: 'close' | 'own') {
  const { row } = await lockOpen(tx, ctx, input.requisitionId);
  if (mode === 'own' && (row.requestedBy !== ctx.userId || row.status !== 'open')) {
    throw field('requisitionId', row.requestedBy === ctx.userId ? 'part_issued' : 'not_yours', row.requestedBy === ctx.userId ? 'Part of this request has been issued: ask the store to close it.' : 'Only whoever asked can withdraw this request.', 'CONFLICT');
  }
  await tx
    .update(stockRequisition)
    .set({ status: 'closed', closedAt: new Date(), closedBy: ctx.userId, closeReason: input.reason })
    .where(eq(stockRequisition.id, row.id));
  await audit({
    action: mode === 'own' ? 'stores.requisition.withdraw' : 'stores.requisition.close',
    entityType: 'stock_requisition',
    entityId: row.id,
    before: { status: row.status },
    after: { status: 'closed', reason: input.reason },
  });
  return { status: 'closed' as const };
}
