import type { Market } from '@/utils/markets';
import { marketOf } from '@/utils/markets';

// The accounting setup every new property starts with (PRD FR-1.3, FR-12.2), by market (Unit 8.1): a hotel
// chart of accounts, standard charge codes and the market's taxes. Accountants edit it afterwards; nothing
// here is fixed except the `systemKey` roles.
// - Nepal: 10 % service charge, then 13 % VAT on the charge plus the service charge.
// - India: GST as CGST + SGST halves. Rooms by price per night (up to ₹7,500: 5 %, above: 18 %), food and
//   drink 5 %, other services 18 %. Rates as of the September 2025 GST changes; an Indian CA should
//   confirm them, and they are data a property changes in Tax settings.
// - Anywhere else: no taxes; the property adds its own.

type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
type AccountRole = 'guest_ledger' | 'city_ledger' | 'advance_deposits' | 'cash' | 'bank' | 'card_clearing' | 'wallet_clearing' | 'rounding';
type AccountTemplate = { code: string; name: string; type: AccountType; systemKey?: AccountRole };
type TaxTemplate = { code: string; name: string; rateBps: number; compoundOrder: number; account: string };
/** A tax on a charge code, optionally only within a slab of the price per night [slabMin, slabMax), in minor units. */
type ChargeTaxTemplate = { tax: string; slabMinMinor?: bigint; slabMaxMinor?: bigint };
type ChargeTemplate = { code: string; name: string; category: 'room' | 'fnb' | 'misc'; account: string; taxes: readonly ChargeTaxTemplate[]; systemKey?: 'room' | 'cancellation_fee' | 'event_hall' | 'event_package' | 'event_extra' | 'event_cancellation_fee' };

/** A kind of tax withheld from vendor payments (Unit 15.1), owed on a liability account. */
type TdsTemplate = { name: string; rateBps: number; account: string };

export type AccountingTemplate = {
  accounts: readonly AccountTemplate[];
  taxes: readonly TaxTemplate[];
  charges: readonly ChargeTemplate[];
  /** Tax withheld from vendor payments, seeded as data the accountant confirms (Unit 15.1). */
  tds: readonly TdsTemplate[];
  /**
   * The VAT rate on purchases a vendor's bill is checked against, to 1 unit of currency per line (Unit
   * 15.1); null where purchase tax rates vary (GST), so any amount up to the line is accepted.
   */
  purchaseVatBps: number | null;
  /** Expenses above this wait for approval unless the property sets its own (Unit 15.2), in minor units. */
  expenseApprovalLimitMinor: bigint;
};

/** An expense category seeded with the chart (Unit 15.2): what the desk picks, and the account it goes to. */
type ExpenseCategoryTemplate = { name: string; nameNe: string; account: string };

/** The same in every market: the expense accounts are the same codes everywhere. In the order the desk sees them. */
export const EXPENSE_CATEGORIES: readonly ExpenseCategoryTemplate[] = [
  { name: 'Groceries and vegetables', nameNe: 'किराना र तरकारी', account: '5400' },
  { name: 'Drinks', nameNe: 'पेय पदार्थ', account: '5410' },
  { name: 'Guest and cleaning supplies', nameNe: 'पाहुना र सरसफाइ सामग्री', account: '5500' },
  { name: 'Electricity and water', nameNe: 'बिजुली र पानी', account: '5600' },
  { name: 'Fuel and gas', nameNe: 'इन्धन र ग्यास', account: '5610' },
  { name: 'Repairs and maintenance', nameNe: 'मर्मत सम्भार', account: '5700' },
  { name: 'Salaries and wages', nameNe: 'तलब र ज्याला', account: '5800' },
  { name: 'Rent', nameNe: 'भाडा', account: '5900' },
  { name: 'Marketing', nameNe: 'बजारीकरण', account: '5910' },
  { name: 'Office and stationery', nameNe: 'कार्यालय र मसलन्द', account: '5920' },
  { name: 'Transport and taxi', nameNe: 'यातायात र ट्याक्सी', account: '5990' },
  { name: 'Other', nameNe: 'अन्य', account: '5990' },
];

const accounts = (wallets: string, inputTax: string, taxAccounts: readonly AccountTemplate[]): AccountTemplate[] => [
  { code: '1000', name: 'Cash on hand', type: 'asset', systemKey: 'cash' },
  { code: '1010', name: 'Bank', type: 'asset', systemKey: 'bank' },
  { code: '1020', name: 'Card clearing', type: 'asset', systemKey: 'card_clearing' },
  { code: '1030', name: wallets, type: 'asset', systemKey: 'wallet_clearing' },
  { code: '1100', name: 'Guest ledger', type: 'asset', systemKey: 'guest_ledger' },
  { code: '1110', name: 'City ledger', type: 'asset', systemKey: 'city_ledger' },
  // Money out (Unit 15.1): VAT paid on purchases, claimed against VAT collected; the stores' stock (Unit 15.4).
  // Payables find 1200 and 2200 by code, as the city ledger finds 5300 (PAYABLES_ACCOUNT_CODES)
  { code: '1200', name: inputTax, type: 'asset' },
  { code: '1300', name: 'Inventory', type: 'asset' },
  { code: '2000', name: 'Advance deposits', type: 'liability', systemKey: 'advance_deposits' },
  ...taxAccounts,
  { code: '2200', name: 'Accounts payable', type: 'liability' },
  { code: '2300', name: 'TDS payable', type: 'liability' },
  { code: '3000', name: 'Owner\'s equity', type: 'equity' },
  { code: '3100', name: 'Retained earnings', type: 'equity' },
  { code: '4000', name: 'Room revenue', type: 'revenue' },
  { code: '4100', name: 'Food revenue', type: 'revenue' },
  { code: '4110', name: 'Beverage revenue', type: 'revenue' },
  { code: '4200', name: 'Laundry revenue', type: 'revenue' },
  { code: '4300', name: 'Other revenue', type: 'revenue' },
  { code: '4400', name: 'Banquet & events', type: 'revenue' },
  { code: '5000', name: 'Bank and gateway charges', type: 'expense' },
  { code: '5100', name: 'Rounding differences', type: 'expense', systemKey: 'rounding' },
  // Where city ledger write-offs go (Unit 11.3): debts that won't be paid, and what an OTA keeps
  { code: '5200', name: 'Bad debts', type: 'expense' },
  { code: '5300', name: 'Commissions', type: 'expense' },
  // What a hotel spends (Units 15.1–15.3): bills and expenses are charged to these
  { code: '5110', name: 'Cash over and short', type: 'expense' },
  { code: '5400', name: 'Food cost', type: 'expense' },
  { code: '5410', name: 'Beverage cost', type: 'expense' },
  { code: '5500', name: 'Guest and housekeeping supplies', type: 'expense' },
  { code: '5600', name: 'Utilities', type: 'expense' },
  { code: '5610', name: 'Fuel and gas', type: 'expense' },
  { code: '5700', name: 'Repairs and maintenance', type: 'expense' },
  { code: '5800', name: 'Salaries and wages', type: 'expense' },
  { code: '5900', name: 'Rent', type: 'expense' },
  { code: '5910', name: 'Marketing', type: 'expense' },
  { code: '5920', name: 'Office and administration', type: 'expense' },
  { code: '5990', name: 'Other expenses', type: 'expense' },
];

const charges = (taxes: { room: readonly ChargeTaxTemplate[]; fnb: readonly ChargeTaxTemplate[]; service: readonly ChargeTaxTemplate[]; other: readonly ChargeTaxTemplate[]; cancellation: readonly ChargeTaxTemplate[] }): ChargeTemplate[] => [
  { code: 'ROOM', name: 'Room', category: 'room', account: '4000', taxes: taxes.room, systemKey: 'room' },
  { code: 'FOOD', name: 'Food', category: 'fnb', account: '4100', taxes: taxes.fnb },
  { code: 'BEV', name: 'Beverage', category: 'fnb', account: '4110', taxes: taxes.fnb },
  { code: 'MINIBAR', name: 'Minibar', category: 'fnb', account: '4110', taxes: taxes.fnb },
  { code: 'LAUNDRY', name: 'Laundry', category: 'misc', account: '4200', taxes: taxes.service },
  { code: 'MISC', name: 'Miscellaneous', category: 'misc', account: '4300', taxes: taxes.other },
  // Posted by the cancellation job (Unit 4.2)
  { code: 'CXL', name: 'Cancellation fee', category: 'misc', account: '4300', taxes: taxes.cancellation, systemKey: 'cancellation_fee' },
  // Posted when an event closes or is cancelled late (Unit 14.3); its meals post under their menu items' codes
  { code: 'HALL', name: 'Hall hire', category: 'misc', account: '4400', taxes: taxes.service, systemKey: 'event_hall' },
  { code: 'EVENT_PKG', name: 'Event package', category: 'misc', account: '4400', taxes: taxes.service, systemKey: 'event_package' },
  { code: 'EVENT_EXTRA', name: 'Event extras', category: 'misc', account: '4400', taxes: taxes.service, systemKey: 'event_extra' },
  { code: 'EVENT_CXL', name: 'Event cancellation fee', category: 'misc', account: '4400', taxes: taxes.other, systemKey: 'event_cancellation_fee' },
];

const on = (...codes: string[]) => codes.map(tax => ({ tax }));

// India: ₹7,500.00 a night is still the lower slab, so the upper one starts at ₹7,500.01
const ROOM_SLAB = 750001n;
const gstRoom = [
  { tax: 'CGST2_5', slabMaxMinor: ROOM_SLAB },
  { tax: 'SGST2_5', slabMaxMinor: ROOM_SLAB },
  { tax: 'CGST9', slabMinMinor: ROOM_SLAB },
  { tax: 'SGST9', slabMinMinor: ROOM_SLAB },
];

export const ACCOUNTING_TEMPLATES: Record<Market, AccountingTemplate> = {
  NP: {
    accounts: accounts('Wallet clearing (Khalti, Fonepay)', 'Input VAT', [
      { code: '2100', name: 'VAT payable', type: 'liability' },
      { code: '2110', name: 'Service charge payable', type: 'liability' },
    ]),
    taxes: [
      { code: 'SC', name: 'Service charge', rateBps: 1000, compoundOrder: 1, account: '2110' },
      { code: 'VAT', name: 'VAT', rateBps: 1300, compoundOrder: 2, account: '2100' },
    ],
    // Cancellation fee and miscellaneous: VAT only, no service was given
    charges: charges({ room: on('SC', 'VAT'), fnb: on('SC', 'VAT'), service: on('SC', 'VAT'), other: on('VAT'), cancellation: on('VAT') }),
    // Income Tax Act rates as commonly applied; the property's accountant confirms them (Tax settings)
    tds: [
      { name: 'Service fee (VAT-registered payee)', rateBps: 150, account: '2300' },
      { name: 'Service fee (payee not VAT-registered)', rateBps: 1500, account: '2300' },
      { name: 'House or building rent', rateBps: 1000, account: '2300' },
    ],
    purchaseVatBps: 1300,
    expenseApprovalLimitMinor: 500000n,
  },
  IN: {
    accounts: accounts('Wallet clearing', 'GST input credit', [
      { code: '2120', name: 'CGST payable', type: 'liability' },
      { code: '2130', name: 'SGST payable', type: 'liability' },
    ]),
    taxes: [
      { code: 'CGST2_5', name: 'CGST 2.5%', rateBps: 250, compoundOrder: 1, account: '2120' },
      { code: 'SGST2_5', name: 'SGST 2.5%', rateBps: 250, compoundOrder: 1, account: '2130' },
      { code: 'CGST9', name: 'CGST 9%', rateBps: 900, compoundOrder: 1, account: '2120' },
      { code: 'SGST9', name: 'SGST 9%', rateBps: 900, compoundOrder: 1, account: '2130' },
    ],
    // A cancellation fee takes the rate of the stay it cancels, approximated by the room slabs on the fee
    charges: charges({ room: gstRoom, fnb: on('CGST2_5', 'SGST2_5'), service: on('CGST9', 'SGST9'), other: on('CGST9', 'SGST9'), cancellation: gstRoom }),
    // TDS sections vary by payee and payment; the accountant adds the ones the hotel uses
    tds: [],
    purchaseVatBps: null,
    expenseApprovalLimitMinor: 300000n,
  },
  OTHER: {
    accounts: accounts('Wallet clearing', 'Input tax', [{ code: '2100', name: 'Tax payable', type: 'liability' }]),
    taxes: [],
    charges: charges({ room: [], fnb: [], service: [], other: [], cancellation: [] }),
    tds: [],
    purchaseVatBps: null,
    expenseApprovalLimitMinor: 5000n,
  },
};

/** The VAT rate a purchase bill's input VAT is checked against in this country, or null for none (Unit 15.1). */
export function purchaseVatBps(country: string | null | undefined): number | null {
  return ACCOUNTING_TEMPLATES[marketOf(country)].purchaseVatBps;
}

/** The expense approval limit a property has until it sets its own (Unit 15.2), in minor units. */
export function defaultExpenseApprovalLimit(country: string | null | undefined): bigint {
  return ACCOUNTING_TEMPLATES[marketOf(country)].expenseApprovalLimitMinor;
}
