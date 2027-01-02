import * as z from 'zod';

// Stores inputs (Unit 15.4, FR-28.4). Quantities arrive as decimal strings of up to 3 decimals and become
// thousandths of the item's unit in the service; unit costs become minor units of the property's currency.

export const STOCK_UNITS = ['kg', 'litre', 'piece', 'packet', 'bottle', 'box', 'can', 'dozen'] as const;
export type StockUnit = (typeof STOCK_UNITS)[number];

/**
 * receipt: in from a vendor's bill; opening: stock there before StayFlo, or found without a bill;
 * issue: out to a department; transfer_out/transfer_in: between two stores (no journal); waste: written
 * off with a reason; adjustment: a count's difference; return: out again when the bill that brought it in
 * is cancelled.
 */
/** `return` is stock going back to a vendor on a cancelled bill; `issue_return` is a department giving issued stock back. */
export const STOCK_MOVEMENT_KINDS = ['receipt', 'opening', 'issue', 'transfer_out', 'transfer_in', 'waste', 'adjustment', 'return', 'issue_return'] as const;

export const STOCK_DEPARTMENTS = ['kitchen', 'housekeeping', 'rooms', 'engineering', 'events', 'other'] as const;
export type StockMovementKind = (typeof STOCK_MOVEMENT_KINDS)[number];
export type StockDepartment = (typeof STOCK_DEPARTMENTS)[number];

const blankToNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value);
const optionalText = (max: number) => z.preprocess(blankToNull, z.string().trim().max(max).nullable());
const isZero = (v: string) => /^0+(?:\.0+)?$/.test(v);
/** A quantity of up to 3 decimals (kg, litres), zero allowed where counted. */
const QUANTITY = /^\d{1,7}(?:\.\d{1,3})?$/;
const quantityOrZero = z.string().trim().regex(QUANTITY);
const quantity = quantityOrZero.refine(v => !isZero(v), 'Not 0');

/** Create (`id` null) or change a store. Switched off, never deleted. */
export const SaveStoreInput = z.object({
  id: z.uuid().nullable(),
  name: z.string().trim().min(2).max(60),
  nameNe: optionalText(60),
  isActive: z.boolean(),
});
export type SaveStoreData = z.output<typeof SaveStoreInput>;

/** Create (`id` null) or change a stock item. A unit can't change once the item has moved. */
export const SaveStockItemInput = z.object({
  id: z.uuid().nullable(),
  name: z.string().trim().min(2).max(80),
  nameNe: optionalText(80),
  unit: z.enum(STOCK_UNITS),
  expenseCategoryId: z.uuid(),
  reorderLevel: z.preprocess(value => blankToNull(value) ?? '0', quantityOrZero),
  isActive: z.boolean(),
});
export type SaveStockItemData = z.output<typeof SaveStockItemInput>;

const itemLines = z
  .array(z.object({ itemId: z.uuid(), quantity }))
  .min(1)
  .max(50)
  .refine(lines => new Set(lines.map(line => line.itemId)).size === lines.length, 'Each item once');

/** Stock issued from a store to a department, at average cost. */
export const IssueStockInput = z.object({
  storeId: z.uuid(),
  department: z.enum(STOCK_DEPARTMENTS),
  note: optionalText(300),
  lines: itemLines,
});
export type IssueStockData = z.output<typeof IssueStockInput>;

/** Issued stock a department gives back unused, at the cost it left at (no more than it took from the store). */
export const ReturnStockInput = z.object({
  storeId: z.uuid(),
  department: z.enum(STOCK_DEPARTMENTS),
  note: optionalText(300),
  lines: itemLines,
});
export type ReturnStockData = z.output<typeof ReturnStockInput>;

/** Stock moved from one store to another at its average cost; no journal. */
export const TransferStockInput = z.object({
  fromStoreId: z.uuid(),
  toStoreId: z.uuid(),
  note: optionalText(300),
  lines: itemLines,
}).refine(input => input.fromStoreId !== input.toStoreId, { path: ['toStoreId'], message: 'Another store' });
export type TransferStockData = z.output<typeof TransferStockInput>;

/** Stock written off (spoiled, broken, expired), with a reason. */
export const WasteStockInput = z.object({
  storeId: z.uuid(),
  reason: z.string().trim().min(1).max(300),
  lines: itemLines,
});
export type WasteStockData = z.output<typeof WasteStockInput>;

/**
 * Stock that is there without a vendor's bill: what a store held when the hotel started with StayFlo, or
 * stock found or given. At the unit cost given, journaled Dr Inventory, Cr Owner's equity.
 */
export const OpeningStockInput = z.object({
  storeId: z.uuid(),
  note: optionalText(300),
  lines: z
    .array(z.object({ itemId: z.uuid(), quantity, unitCost: z.string().trim().regex(/^\d{1,10}(?:\.\d{1,3})?$/) }))
    .min(1)
    .max(100)
    .refine(lines => new Set(lines.map(line => line.itemId)).size === lines.length, 'Each item once'),
});
export type OpeningStockData = z.output<typeof OpeningStockInput>;

/**
 * A count of one store: what is there of each item counted (items left out aren't counted). A difference
 * needs a reason.
 */
export const CountStockInput = z.object({
  storeId: z.uuid(),
  reason: optionalText(300),
  lines: z
    .array(z.object({ itemId: z.uuid(), counted: quantityOrZero }))
    .min(1)
    .max(500)
    .refine(lines => new Set(lines.map(line => line.itemId)).size === lines.length, 'Each item once'),
});
export type CountStockData = z.output<typeof CountStockInput>;

// Kitchen requisitions and recipes (Unit 15.5, FR-28.5)

/** open: nothing issued yet; part_issued: some issued, more to come; issued: all of it; closed: ended with a reason. */
export const REQUISITION_STATUSES = ['open', 'part_issued', 'issued', 'closed'] as const;
export type RequisitionStatus = (typeof REQUISITION_STATUSES)[number];

/** The kitchen asks a store for stock (`stores.request`). */
export const RequestStockInput = z.object({
  storeId: z.uuid(),
  note: optionalText(300),
  lines: itemLines,
});
export type RequestStockData = z.output<typeof RequestStockInput>;

/**
 * The storekeeper issues a requisition, in full or in part (`stores.issue`): for each item, how much goes
 * now (0 for nothing yet). It is issued to the requisition's department like any issue.
 */
export const IssueRequisitionInput = z.object({
  requisitionId: z.uuid(),
  lines: z
    .array(z.object({ itemId: z.uuid(), quantity: quantityOrZero }))
    .min(1)
    .max(50)
    .refine(lines => new Set(lines.map(line => line.itemId)).size === lines.length, 'Each item once')
    .refine(lines => lines.some(line => !isZero(line.quantity)), 'Something to issue'),
});
export type IssueRequisitionData = z.output<typeof IssueRequisitionInput>;

/** Ends a requisition that won't be issued (further), with a reason. */
export const CloseRequisitionInput = z.object({
  requisitionId: z.uuid(),
  reason: z.string().trim().min(2).max(200),
});
export type CloseRequisitionData = z.output<typeof CloseRequisitionInput>;

/**
 * A menu item's recipe (`menu.manage`): the stock in a batch and the portions it makes (1 for one
 * portion). No lines removes the recipe. For costing only: a sale never moves stock.
 */
export const SaveRecipeInput = z.object({
  menuItemId: z.uuid(),
  portions: z.coerce.number().int().min(1).max(1000),
  lines: z
    .array(z.object({ itemId: z.uuid(), quantity }))
    .max(40)
    .refine(lines => new Set(lines.map(line => line.itemId)).size === lines.length, 'Each item once'),
});
export type SaveRecipeData = z.output<typeof SaveRecipeInput>;
