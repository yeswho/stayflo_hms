import * as z from 'zod';
import { normalizeTaxId } from '@/utils/markets';

// Payables inputs (Unit 15.1, FR-28.1). Money and quantities arrive as decimal strings and become minor
// units (money, in the property's currency) and thousandths (quantities) in the service.

const blankToNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value);
const optionalText = (max: number) => z.preprocess(blankToNull, z.string().trim().max(max).nullable());
const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** An amount with at most 3 decimals (the currency's digits are checked when converted). */
const AMOUNT = /^\d{1,10}(?:\.\d{1,3})?$/;
const isZero = (v: string) => /^0+(?:\.0+)?$/.test(v);
const amount = z.string().trim().regex(AMOUNT).refine(v => !isZero(v), 'Not 0');
/** Zero or more, for VAT and prices. */
const amountOrZero = z.string().trim().regex(AMOUNT);
/** A tax ID (PAN, GSTIN, …), normalized; its format for the property's market is checked by the service. */
const taxId = z.preprocess(value => (typeof value === 'string' ? normalizeTaxId(value) || null : value), z.string().max(20).nullable());

/** Create (`id` null) or change a vendor. */
export const SaveVendorInput = z.object({
  id: z.uuid().nullable(),
  name: z.string().trim().min(2).max(120),
  taxId,
  vatRegistered: z.boolean(),
  contactName: optionalText(120),
  phone: z.preprocess(blankToNull, z.string().trim().min(5).max(30).nullable()),
  email: z.preprocess(blankToNull, z.email().max(200).nullable()),
  address: optionalText(300),
  paymentTermsDays: z.number().int().min(0).max(365),
  defaultAccountId: z.uuid().nullable(),
  isActive: z.boolean(),
});
export type SaveVendorData = z.output<typeof SaveVendorInput>;

/** Up to 100 lines; a quantity of up to 3 decimals (kg, litres), a unit price and the line's VAT from the bill. */
const BillLineInput = z.object({
  accountId: z.uuid(),
  description: z.string().trim().min(1).max(200),
  quantity: z.string().trim().regex(/^\d{1,7}(?:\.\d{1,3})?$/).refine(v => !isZero(v), 'Not 0'),
  unitPrice: amountOrZero,
  vat: amountOrZero,
  /** The expense category it was picked under (Unit 15.2); `accountId` is then that category's account. */
  expenseCategoryId: z.uuid().nullable().default(null),
  /** A stock item received into a store (Unit 15.4); the line is then charged to Inventory, whatever `accountId` says. */
  stockItemId: z.uuid().nullable().default(null),
  storeId: z.uuid().nullable().default(null),
  /** The event the cost belongs to (Unit 15.6); not on a stock line, which goes into a store. */
  eventId: z.uuid().nullable().default(null),
})
  .refine(line => (line.stockItemId === null) === (line.storeId === null), { path: ['storeId'], message: 'Store and item together' })
  .refine(line => line.eventId === null || line.stockItemId === null, { path: ['eventId'], message: 'Stock goes into a store, not to an event' });

/**
 * A vendor's bill as the paper says: its number, its date (not after the business date) and its lines.
 * A blank due date is the bill date plus the vendor's terms.
 */
export const RecordBillInput = z.object({
  vendorId: z.uuid(),
  billNumber: z.string().trim().min(1).max(40),
  billDate: z.string().regex(DATE),
  dueDate: z.preprocess(blankToNull, z.string().regex(DATE).nullable()),
  note: optionalText(300),
  /** A photo or PDF of the paper bill, uploaded first (Unit 15.2). */
  attachmentKey: z.preprocess(blankToNull, z.string().trim().min(1).max(300).nullable()).default(null),
  lines: z.array(BillLineInput).min(1).max(100),
});
export type RecordBillData = z.output<typeof RecordBillInput>;

export const AP_METHODS = ['bank', 'cash', 'other'] as const;

/**
 * Money paid to a vendor, to its oldest open bills first, never more than it is owed. With a TDS type, the
 * tax is worked out on `tdsBase` (usually the bills' amount before VAT) and withheld: the vendor gets the
 * amount less the TDS.
 */
export const RecordVendorPaymentInput = z.object({
  vendorId: z.uuid(),
  method: z.enum(AP_METHODS),
  amount,
  reference: optionalText(100),
  tdsTypeId: z.uuid().nullable(),
  tdsBase: z.preprocess(blankToNull, amount.nullable()),
});
export type RecordVendorPaymentData = z.output<typeof RecordVendorPaymentInput>;

/** A vendor's credit note against one bill: an amount before VAT on an account, its VAT, and why. */
export const RecordVendorCreditInput = z.object({
  billId: z.uuid(),
  accountId: z.uuid(),
  creditNumber: optionalText(40),
  amount,
  vat: amountOrZero,
  reason: z.string().trim().min(3).max(300),
});
export type RecordVendorCreditData = z.output<typeof RecordVendorCreditInput>;

/** Cancel a bill entered by mistake: only one with nothing paid or credited on it. */
export const CancelBillInput = z.object({
  billId: z.uuid(),
  reason: z.string().trim().min(3).max(300),
});
export type CancelBillData = z.output<typeof CancelBillInput>;

/** A storage reference (`<target>:<key>` or a bare key); the service checks it is this property's receipt. */
const storageRef = z.string().trim().min(1).max(300);

/**
 * Money spent on the spot (Unit 15.2, FR-28.2): the total paid and the VAT in it, a category, how it was
 * paid and who was paid (a vendor, or typed). VAT needs the payee's tax ID (or a VAT-registered vendor).
 */
export const RecordExpenseInput = z.object({
  /** What it was for: the expense's name in the list. */
  description: z.string().trim().min(1).max(120),
  categoryId: z.uuid(),
  total: amount,
  vat: amountOrZero,
  method: z.enum(AP_METHODS),
  vendorId: z.uuid().nullable(),
  payee: optionalText(120),
  payeeTaxId: taxId,
  reference: optionalText(100),
  note: optionalText(300),
  receiptKey: z.preprocess(blankToNull, storageRef.nullable()),
  /** The event the cost belongs to (Unit 15.6). */
  eventId: z.preprocess(blankToNull, z.uuid().nullable()).default(null),
});
export type RecordExpenseData = z.output<typeof RecordExpenseInput>;

/** Approve a waiting expense, or reject it with a reason. */
export const DecideExpenseInput = z.object({
  expenseId: z.uuid(),
  approved: z.boolean(),
  reason: optionalText(300),
}).refine(value => value.approved || (value.reason !== null && value.reason.length >= 3), { path: ['reason'], message: 'required' });
export type DecideExpenseData = z.output<typeof DecideExpenseInput>;

/** Undo a journaled expense with a reason: its entry is reversed. */
export const ReverseExpenseInput = z.object({
  expenseId: z.uuid(),
  reason: z.string().trim().min(3).max(300),
});
export type ReverseExpenseData = z.output<typeof ReverseExpenseInput>;

/** The property's expense approval limit, in its currency (0: every expense waits, unless an approver records it). */
export const PayablesSettingsInput = z.object({
  approvalLimit: amountOrZero,
});
export type PayablesSettingsData = z.output<typeof PayablesSettingsInput>;

/** What the browser is about to upload as a receipt or a bill's photo. */
export const ReceiptUploadInput = z.object({
  contentType: z.string().max(100),
  bytes: z.number().int().positive(),
});

/** Create (`id` null) or change an expense category. */
export const SaveExpenseCategoryInput = z.object({
  id: z.uuid().nullable(),
  name: z.string().trim().min(2).max(60),
  nameNe: optionalText(60),
  accountId: z.uuid(),
  isActive: z.boolean(),
});
export type SaveExpenseCategoryData = z.output<typeof SaveExpenseCategoryInput>;

/**
 * The notes a drawer is counted by, largest first, in minor units (Unit 15.3, FR-28.3); coins are counted as
 * one amount. A market without a list is counted as a total.
 */
const CASH_NOTES: Record<string, readonly number[]> = {
  NP: [100000, 50000, 10000, 5000, 2000, 1000, 500],
  IN: [50000, 20000, 10000, 5000, 2000, 1000],
};
export const cashNotesOf = (country: string): readonly number[] => CASH_NOTES[country] ?? [];

/**
 * The day's cash count: by note (how many of each of the market's notes, and the coins as an amount) or as a
 * total. A difference from the expected amount needs a reason.
 */
export const CountCashInput = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('notes'),
    notes: z.array(z.object({ valueMinor: z.number().int().positive(), quantity: z.number().int().min(0).max(100000) })).min(1).max(20),
    coins: amountOrZero,
    reason: optionalText(300),
  }),
  z.object({
    mode: z.literal('total'),
    total: amountOrZero,
    reason: optionalText(300),
  }),
]);
export type CountCashData = z.output<typeof CountCashInput>;

const CASH_TRANSFER_DIRECTIONS = ['deposit', 'withdrawal'] as const;

/** Cash taken to the bank (a deposit) or brought from it (a withdrawal); a deposit needs its slip number. */
export const TransferCashInput = z.object({
  direction: z.enum(CASH_TRANSFER_DIRECTIONS),
  amount,
  reference: optionalText(60),
  note: optionalText(300),
});
export type TransferCashData = z.output<typeof TransferCashInput>;
