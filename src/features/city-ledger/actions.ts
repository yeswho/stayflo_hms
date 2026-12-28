'use server';

import { action } from '@/server/action';
import { LinkWindowInput, RecordArPaymentInput, SaveCompanyAccountInput, SendStatementInput, TransferToCityLedgerInput, WriteOffInput } from './model';
import * as accounts from './service/accounts';
import * as ledger from './service/ledger';

// The city ledger (Unit 11.3, FR-23.3): company accounts, billing windows to them, and collecting what they
// owe. Payments and write-offs are journaled when they are recorded; transfers at night audit.

export const saveCompanyAccount = action(
  { name: 'city_ledger.account.save', scope: 'property', permission: 'city_ledger.manage', input: SaveCompanyAccountInput },
  ({ ctx, tx, input, audit }) => accounts.saveCompanyAccount(ctx, tx, input, audit),
);

/** Bills a folio window to a company account, or stops; at check-out its balance moves to the city ledger. */
export const linkWindow = action(
  { name: 'city_ledger.window.link', scope: 'property', permission: 'city_ledger.transfer', input: LinkWindowInput },
  ({ ctx, tx, input, audit }) => accounts.linkWindow(ctx, tx, input, audit),
);

/** Moves a window's balance to a company account now (invoicing what isn't invoiced yet). */
export const transferToCityLedger = action(
  { name: 'city_ledger.transfer', scope: 'property', permission: 'city_ledger.transfer', idempotent: true, input: TransferToCityLedgerInput },
  ({ ctx, tx, input, audit }) => ledger.transferToCityLedger(ctx, tx, input, audit),
);

export const recordArPayment = action(
  { name: 'city_ledger.payment', scope: 'property', permission: 'city_ledger.payment', idempotent: true, input: RecordArPaymentInput },
  ({ ctx, tx, input, audit }) => ledger.recordArPayment(ctx, tx, input, audit),
);

export const writeOffItem = action(
  { name: 'city_ledger.write_off', scope: 'property', permission: 'city_ledger.write_off', idempotent: true, input: WriteOffInput },
  ({ ctx, tx, input, audit }) => ledger.writeOff(ctx, tx, input, audit),
);

/** Emails the account a statement of what it owes today, with the PDF. */
export const sendStatement = action(
  { name: 'city_ledger.statement.send', scope: 'property', permission: 'city_ledger.manage', idempotent: true, input: SendStatementInput },
  ({ ctx, tx, input, audit }) => ledger.sendStatement(ctx, tx, input, audit),
);
