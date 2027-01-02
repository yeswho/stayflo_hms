'use server';

import { action } from '@/server/action';
import { CloseRequisitionInput, CountStockInput, IssueRequisitionInput, IssueStockInput, OpeningStockInput, RequestStockInput, ReturnStockInput, SaveRecipeInput, SaveStockItemInput, SaveStoreInput, TransferStockInput, WasteStockInput } from './model';
import * as catalog from './service/catalog';
import * as movements from './service/movements';
import * as recipes from './service/recipes';
import * as requisitions from './service/requisitions';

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

export const returnStock = action(
  { name: 'stores.issue_return', scope: 'property', permission: 'stores.issue', idempotent: true, input: ReturnStockInput },
  ({ ctx, tx, input, audit }) => movements.returnStock(ctx, tx, input, audit),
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

// Kitchen requisitions and recipes (Unit 15.5, FR-28.5)

/** The kitchen asks a store for stock. */
export const requestStock = action(
  { name: 'stores.requisition.create', scope: 'property', permission: 'stores.request', idempotent: true, input: RequestStockInput },
  ({ ctx, tx, input, audit }) => requisitions.requestStock(ctx, tx, input, audit),
);

/** Whoever asked withdraws their request before anything is issued. */
export const withdrawRequisition = action(
  { name: 'stores.requisition.withdraw', scope: 'property', permission: 'stores.request', input: CloseRequisitionInput },
  ({ ctx, tx, input, audit }) => requisitions.closeRequisition(ctx, tx, input, audit, 'own'),
);

/** The storekeeper issues a request in full or in part: an issue to its department. */
export const issueRequisition = action(
  { name: 'stores.requisition.issue', scope: 'property', permission: 'stores.issue', idempotent: true, input: IssueRequisitionInput },
  ({ ctx, tx, input, audit }) => requisitions.issueRequisition(ctx, tx, input, audit),
);

/** The storekeeper closes a request that won't be (fully) given, with a reason. */
export const closeRequisition = action(
  { name: 'stores.requisition.close', scope: 'property', permission: 'stores.issue', input: CloseRequisitionInput },
  ({ ctx, tx, input, audit }) => requisitions.closeRequisition(ctx, tx, input, audit, 'close'),
);

/** A menu item's recipe, for its cost; no lines removes it. */
export const saveRecipe = action(
  { name: 'stores.recipe.save', scope: 'property', permission: 'menu.manage', input: SaveRecipeInput },
  ({ ctx, tx, input, audit }) => recipes.saveRecipe(ctx, tx, input, audit),
);
