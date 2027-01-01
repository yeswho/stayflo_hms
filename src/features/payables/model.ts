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
});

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
