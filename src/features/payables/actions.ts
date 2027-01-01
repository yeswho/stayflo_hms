'use server';

import { z } from 'zod';
import { action } from '@/server/action';
import { can } from '@/server/rbac';
import { isOwnKey, newObjectKey, presignDownload, presignUpload, storageConfigured, UPLOAD_KINDS } from '@/server/storage';
import { requireTenant } from '@/server/tenant';
import { CancelBillInput, CountCashInput, DecideExpenseInput, PayablesSettingsInput, ReceiptUploadInput, RecordBillInput, RecordExpenseInput, RecordVendorCreditInput, RecordVendorPaymentInput, ReverseExpenseInput, SaveExpenseCategoryInput, SaveVendorInput, TransferCashInput } from './model';
import * as cash from './service/cash';
import * as categories from './service/expenseCategories';
import * as expenses from './service/expenses';
import * as ledger from './service/ledger';
import * as vendors from './service/vendors';

// Accounts payable (Unit 15.1, FR-28.1): vendors, their bills, paying them (with TDS), credit notes and
// cancelling a bill entered by mistake. Every bill, payment, credit and cancellation is journaled at once.

export const saveVendor = action(
  { name: 'payables.vendor.save', scope: 'property', permission: 'payables.manage', input: SaveVendorInput },
  ({ ctx, tx, input, audit }) => vendors.saveVendor(ctx, tx, input, audit),
);

export const recordBill = action(
  { name: 'payables.bill.record', scope: 'property', permission: 'payables.manage', idempotent: true, input: RecordBillInput },
  ({ ctx, tx, input, audit }) => ledger.recordBill(ctx, tx, input, audit),
);

/** Cancels a bill with nothing paid or credited on it; its journal entry is reversed. */
export const cancelBill = action(
  { name: 'payables.bill.cancel', scope: 'property', permission: 'payables.manage', idempotent: true, input: CancelBillInput },
  ({ ctx, tx, input, audit }) => ledger.cancelBill(ctx, tx, input, audit),
);

export const recordVendorCredit = action(
  { name: 'payables.credit.record', scope: 'property', permission: 'payables.manage', idempotent: true, input: RecordVendorCreditInput },
  ({ ctx, tx, input, audit }) => ledger.recordVendorCredit(ctx, tx, input, audit),
);

export const recordVendorPayment = action(
  { name: 'payables.payment.record', scope: 'property', permission: 'payables.pay', idempotent: true, input: RecordVendorPaymentInput },
  ({ ctx, tx, input, audit }) => ledger.recordVendorPayment(ctx, tx, input, audit),
);

// Quick expenses (Unit 15.2, FR-28.2): recorded by the desk, journaled at once up to the approval limit,
// otherwise approved or rejected by a manager; undone by a reversal.

export const recordExpense = action(
  { name: 'expense.record', scope: 'property', permission: 'expense.record', idempotent: true, input: RecordExpenseInput },
  ({ ctx, tx, input, audit }) => expenses.recordExpense(ctx, tx, input, audit),
);

export const decideExpense = action(
  { name: 'expense.decide', scope: 'property', permission: 'expense.approve', idempotent: true, input: DecideExpenseInput },
  ({ ctx, tx, input, audit }) => expenses.decideExpense(ctx, tx, input, audit),
);

/** Reverses a journaled expense: an approver any, whoever recorded it on the same business date (service). */
export const reverseExpense = action(
  { name: 'expense.reverse', scope: 'property', permission: 'expense.record', idempotent: true, input: ReverseExpenseInput },
  ({ ctx, tx, input, audit }) => expenses.reverseExpense(ctx, tx, input, audit),
);

// The cash drawer (Unit 15.3, FR-28.3): counted once a business date; cash to and from the bank.

export const countCash = action(
  { name: 'cash.count', scope: 'property', permission: 'cash.count', idempotent: true, input: CountCashInput },
  ({ ctx, tx, input, audit }) => cash.countCash(ctx, tx, input, audit),
);

export const transferCash = action(
  { name: 'cash.transfer', scope: 'property', permission: 'cash.transfer', idempotent: true, input: TransferCashInput },
  ({ ctx, tx, input, audit }) => cash.transferCash(ctx, tx, input, audit),
);

/** Expense categories are chart data: accounting.manage, like the chart of accounts. */
export const saveExpenseCategory = action(
  { name: 'expense_category.save', scope: 'property', permission: 'accounting.manage', idempotent: true, input: SaveExpenseCategoryInput },
  ({ ctx, tx, input, audit }) => categories.saveExpenseCategory(ctx, tx, input, audit),
);

export const updatePayablesSettings = action(
  { name: 'payables.settings.update', scope: 'property', permission: 'accounting.manage', input: PayablesSettingsInput },
  ({ ctx, tx, input, audit }) => expenses.updatePayablesSettings(ctx, tx, input, audit),
);

async function tenantOrNull(propertySlug: unknown) {
  if (typeof propertySlug !== 'string') {
    return null;
  }
  try {
    return await requireTenant(propertySlug);
  } catch {
    return null;
  }
}

/**
 * Where the browser uploads a receipt or a bill's photo: a fresh key under the property's prefix and a
 * five-minute PUT URL for that type and size. Nothing is stored until an expense or bill names the key, so
 * not an `action()`. Null without `expense.record` or `payables.manage`, without storage, or for a type or
 * size that isn't allowed.
 */
export async function requestReceiptUpload(propertySlug: string, input: unknown): Promise<{ key: string; url: string } | null> {
  const parsed = ReceiptUploadInput.safeParse(input);
  if (!parsed.success || parsed.data.bytes > UPLOAD_KINDS.receipt.maxBytes || !(await storageConfigured())) {
    return null;
  }
  const ctx = await tenantOrNull(propertySlug);
  if (!ctx || !(can(ctx, 'expense.record') || can(ctx, 'payables.manage'))) {
    return null;
  }
  const key = await newObjectKey(ctx, 'receipt', parsed.data.contentType);
  return key ? { key, url: await presignUpload(ctx, 'receipt', key, parsed.data.contentType, parsed.data.bytes) } : null;
}

/** A one-minute link to a receipt or bill photo of this property, for whoever may see expenses or payables. Null otherwise. */
export async function openReceipt(propertySlug: string, key: unknown): Promise<string | null> {
  const ctx = await tenantOrNull(propertySlug);
  const ref = z.string().max(300).safeParse(key);
  if (!ctx || !ref.success || !(can(ctx, 'expense.record') || can(ctx, 'payables.read')) || !isOwnKey(ctx, 'receipt', ref.data)) {
    return null;
  }
  return presignDownload(ctx, 'receipt', ref.data);
}
