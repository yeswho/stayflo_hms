'use server';

import { action } from '@/server/action';
import { CancelBillInput, RecordBillInput, RecordVendorCreditInput, RecordVendorPaymentInput, SaveVendorInput } from './model';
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
