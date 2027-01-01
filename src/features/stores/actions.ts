'use server';

import { action } from '@/server/action';
import { CountStockInput, IssueStockInput, OpeningStockInput, SaveStockItemInput, SaveStoreInput, TransferStockInput, WasteStockInput } from './model';
import * as catalog from './service/catalog';
import * as movements from './service/movements';

// Stores (Unit 15.4, FR-28.4): stores and stock items, opening stock, issues to departments, transfers between
// stores, waste and counts. Stock comes in on vendors' bills through payables. Every movement is kept.

export const saveStore = action(
  { name: 'stores.store.save', scope: 'property', permission: 'stores.manage', input: SaveStoreInput },
  ({ ctx, tx, input, audit }) => catalog.saveStore(ctx, tx, input, audit),
);

export const saveStockItem = action(
  { name: 'stores.item.save', scope: 'property', permission: 'stores.manage', input: SaveStockItemInput },
  ({ ctx, tx, input, audit }) => catalog.saveStockItem(ctx, tx, input, audit),
);

/** Stock there without a vendor's bill, at a unit cost: journaled Dr Inventory, Cr Owner's equity. */
export const receiveOpeningStock = action(
  { name: 'stores.opening', scope: 'property', permission: 'stores.manage', idempotent: true, input: OpeningStockInput },
  ({ ctx, tx, input, audit }) => movements.receiveOpeningStock(ctx, tx, input, audit),
);

export const issueStock = action(
  { name: 'stores.issue', scope: 'property', permission: 'stores.issue', idempotent: true, input: IssueStockInput },
  ({ ctx, tx, input, audit }) => movements.issueStock(ctx, tx, input, audit),
);

export const transferStock = action(
  { name: 'stores.transfer', scope: 'property', permission: 'stores.issue', idempotent: true, input: TransferStockInput },
  ({ ctx, tx, input, audit }) => movements.transferStock(ctx, tx, input, audit),
);

export const wasteStock = action(
  { name: 'stores.waste', scope: 'property', permission: 'stores.issue', idempotent: true, input: WasteStockInput },
  ({ ctx, tx, input, audit }) => movements.wasteStock(ctx, tx, input, audit),
);

export const countStock = action(
  { name: 'stores.count', scope: 'property', permission: 'stores.count', idempotent: true, input: CountStockInput },
  ({ ctx, tx, input, audit }) => movements.countStock(ctx, tx, input, audit),
);
