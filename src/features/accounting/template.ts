// The accounting setup every new property starts with (PRD FR-1.3, FR-12.2): a hotel chart of accounts,
// standard charge codes and Nepal's taxes (10 % service charge, then 13 % VAT on the charge plus the
// service charge). Accountants edit it afterwards; nothing here is fixed except the `systemKey` roles.

type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
type AccountRole = 'guest_ledger' | 'city_ledger' | 'advance_deposits' | 'cash' | 'bank' | 'card_clearing' | 'wallet_clearing' | 'rounding';

export const ACCOUNT_TEMPLATE: readonly { code: string; name: string; type: AccountType; systemKey?: AccountRole }[] = [
  { code: '1000', name: 'Cash on hand', type: 'asset', systemKey: 'cash' },
  { code: '1010', name: 'Bank', type: 'asset', systemKey: 'bank' },
  { code: '1020', name: 'Card clearing', type: 'asset', systemKey: 'card_clearing' },
  { code: '1030', name: 'Wallet clearing (Khalti, Fonepay)', type: 'asset', systemKey: 'wallet_clearing' },
  { code: '1100', name: 'Guest ledger', type: 'asset', systemKey: 'guest_ledger' },
  { code: '1110', name: 'City ledger', type: 'asset', systemKey: 'city_ledger' },
  { code: '2000', name: 'Advance deposits', type: 'liability', systemKey: 'advance_deposits' },
  { code: '2100', name: 'VAT payable', type: 'liability' },
  { code: '2110', name: 'Service charge payable', type: 'liability' },
  { code: '2200', name: 'Accounts payable', type: 'liability' },
  { code: '3000', name: 'Owner\'s equity', type: 'equity' },
  { code: '3100', name: 'Retained earnings', type: 'equity' },
  { code: '4000', name: 'Room revenue', type: 'revenue' },
  { code: '4100', name: 'Food revenue', type: 'revenue' },
  { code: '4110', name: 'Beverage revenue', type: 'revenue' },
  { code: '4200', name: 'Laundry revenue', type: 'revenue' },
  { code: '4300', name: 'Other revenue', type: 'revenue' },
  { code: '5000', name: 'Bank and gateway charges', type: 'expense' },
  { code: '5100', name: 'Rounding differences', type: 'expense', systemKey: 'rounding' },
];

export const TAX_TEMPLATE = [
  { code: 'SC', name: 'Service charge', rateBps: 1000, compoundOrder: 1, account: '2110' },
  { code: 'VAT', name: 'VAT', rateBps: 1300, compoundOrder: 2, account: '2100' },
] as const;

export const CHARGE_TEMPLATE: readonly { code: string; name: string; category: 'room' | 'fnb' | 'misc'; account: string; taxes: readonly ('SC' | 'VAT')[]; systemKey?: 'room' | 'cancellation_fee' }[] = [
  { code: 'ROOM', name: 'Room', category: 'room', account: '4000', taxes: ['SC', 'VAT'], systemKey: 'room' },
  { code: 'FOOD', name: 'Food', category: 'fnb', account: '4100', taxes: ['SC', 'VAT'] },
  { code: 'BEV', name: 'Beverage', category: 'fnb', account: '4110', taxes: ['SC', 'VAT'] },
  { code: 'MINIBAR', name: 'Minibar', category: 'fnb', account: '4110', taxes: ['SC', 'VAT'] },
  { code: 'LAUNDRY', name: 'Laundry', category: 'misc', account: '4200', taxes: ['SC', 'VAT'] },
  { code: 'MISC', name: 'Miscellaneous', category: 'misc', account: '4300', taxes: ['VAT'] },
  // Posted by the cancellation job (Unit 4.2). VAT only: no service was given, so no service charge
  { code: 'CXL', name: 'Cancellation fee', category: 'misc', account: '4300', taxes: ['VAT'], systemKey: 'cancellation_fee' },
];
