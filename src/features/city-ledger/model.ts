import * as z from 'zod';
import { normalizeTaxId } from '@/utils/markets';

// City ledger inputs (Unit 11.3, FR-23.3). Money arrives as a decimal string and becomes minor units in the
// property's currency in the service.

const blankToNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value);
const optionalText = (max: number) => z.preprocess(blankToNull, z.string().trim().max(max).nullable());
/** A positive amount with at most the currency's decimals (checked when converted). */
const AMOUNT = /^\d{1,10}(?:\.\d{1,3})?$/;
const amount = z.string().trim().regex(AMOUNT).refine(v => !/^0+(?:\.0+)?$/.test(v), 'Not 0');
/** A tax ID (PAN, GSTIN, …), normalized; its format for the property's market is checked by the service. */
const taxId = z.preprocess(value => (typeof value === 'string' ? normalizeTaxId(value) || null : value), z.string().max(20).nullable());

/** Create (`id` null) or change a company account. A blank credit limit is no limit. */
export const SaveCompanyAccountInput = z.object({
  id: z.uuid().nullable(),
  name: z.string().trim().min(2).max(120),
  taxId,
  email: z.preprocess(blankToNull, z.email().max(200).nullable()),
  address: optionalText(300),
  contactName: optionalText(120),
  creditLimit: z.preprocess(blankToNull, z.string().trim().regex(AMOUNT).nullable()),
  paymentTermsDays: z.number().int().min(0).max(365),
  isActive: z.boolean(),
  /** A company, or a travel agency that books through the partner portal and earns commission (Unit 12.2). An OTA account stays one. */
  kind: z.enum(['company', 'agency']).default('company'),
  /** An agency's commission on room revenue before tax, as a percentage with up to two decimals; blank is none. */
  commission: z.preprocess(blankToNull, z.string().trim().regex(/^\d{1,2}(?:\.\d{1,2})?$/).nullable()).default(null),
});
export type SaveCompanyAccountData = z.output<typeof SaveCompanyAccountInput>;

/** Bill a folio window to a company account (null: stop billing it). Its payee becomes the company. */
export const LinkWindowInput = z.object({
  folioId: z.uuid(),
  companyAccountId: z.uuid().nullable(),
});
export type LinkWindowData = z.output<typeof LinkWindowInput>;

/** Move a window's balance to a company account now: what isn't invoiced yet is invoiced first. */
export const TransferToCityLedgerInput = z.object({
  folioId: z.uuid(),
  companyAccountId: z.uuid(),
});
export type TransferToCityLedgerData = z.output<typeof TransferToCityLedgerInput>;

export const AR_METHODS = ['bank', 'cash', 'card_terminal', 'other'] as const;

/**
 * Money a company paid. Allocated to the items given, or else to the oldest open items first; never more
 * than the account owes.
 */
export const RecordArPaymentInput = z.object({
  companyAccountId: z.uuid(),
  method: z.enum(AR_METHODS),
  amount,
  reference: optionalText(100),
  allocations: z.array(z.object({ itemId: z.uuid(), amount })).min(1).max(200).nullable(),
});
export type RecordArPaymentData = z.output<typeof RecordArPaymentInput>;

/** Part or all of an item that won't be collected, charged to an expense account. */
export const WriteOffInput = z.object({
  itemId: z.uuid(),
  accountId: z.uuid(),
  amount,
  reason: z.string().trim().min(3).max(300),
});
export type WriteOffData = z.output<typeof WriteOffInput>;

/** Email a statement of what the account owes today, as a PDF, to its statement address. */
export const SendStatementInput = z.object({ companyAccountId: z.uuid() });
export type SendStatementData = z.output<typeof SendStatementInput>;
