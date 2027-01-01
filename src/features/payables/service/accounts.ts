import type { DbExecutor } from '@/server/db';
import { and, eq, inArray } from 'drizzle-orm';
import { METHOD_ACCOUNT_ROLE, roleAccounts } from '@/features/accounting';
import { account, event } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import 'server-only';

// The accounts payables journal to (Unit 15.1, ADR-043). Input VAT and Accounts payable are found by their
// template codes, as the city ledger finds 5300 Commissions: a new `account_system_key` value couldn't be
// used by the backfill in the same migration run (Postgres refuses a new enum value in its own transaction).

type Scope = { orgId: string; propertyId: string };

/** The template's codes: 1200 Input VAT (an asset), 2200 Accounts payable (a liability). */
export const PAYABLES_ACCOUNT_CODES = { inputTax: '1200', payable: '2200' } as const;

const missing = (code: string, what: string) =>
  new DomainError('CONFLICT', `The chart of accounts has no active ${what} account ${code}.`, { fieldErrors: { accounts: ['not_set_up', code] } });

/** Input VAT and Accounts payable, active and of the right type; refuses a chart of accounts without them. */
export async function payablesAccounts(tx: DbExecutor, scope: Scope): Promise<{ inputTax: string; payable: string }> {
  const rows = await tx
    .select({ id: account.id, code: account.code, type: account.type })
    .from(account)
    .where(and(eq(account.orgId, scope.orgId), eq(account.propertyId, scope.propertyId), eq(account.isActive, true), inArray(account.code, Object.values(PAYABLES_ACCOUNT_CODES))));
  const inputTax = rows.find(row => row.code === PAYABLES_ACCOUNT_CODES.inputTax && row.type === 'asset');
  const payable = rows.find(row => row.code === PAYABLES_ACCOUNT_CODES.payable && row.type === 'liability');
  if (!payable) {
    throw missing(PAYABLES_ACCOUNT_CODES.payable, 'accounts payable');
  }
  if (!inputTax) {
    throw missing(PAYABLES_ACCOUNT_CODES.inputTax, 'input VAT');
  }
  return { inputTax: inputTax.id, payable: payable.id };
}

/** The account a payment method's money leaves from: cash on hand for cash, the bank for bank and other. */
export async function methodAccount(tx: DbExecutor, scope: Scope, method: 'cash' | 'bank' | 'other'): Promise<string> {
  const roles = await roleAccounts(tx, scope);
  const id = roles.get(METHOD_ACCOUNT_ROLE[method]);
  if (!id) {
    throw new DomainError('CONFLICT', 'The chart of accounts has no account for this payment method.', { fieldErrors: { accounts: ['unmapped', method] } });
  }
  return id;
}

/**
 * An account a bill line (or a vendor's default, or a credit) can be charged to: an active expense account,
 * or an asset account that no posting relies on (Inventory, a prepaid). Never a role account such as cash or
 * a ledger, nor Input VAT or Accounts payable, which the bill journals by itself.
 */
export async function lineAccount(tx: DbExecutor, scope: Scope, id: string, name: string) {
  const [row] = await tx
    .select({ id: account.id, code: account.code, name: account.name, type: account.type, systemKey: account.systemKey, isActive: account.isActive })
    .from(account)
    .where(and(eq(account.orgId, scope.orgId), eq(account.propertyId, scope.propertyId), eq(account.id, id)));
  const usable = row
    && row.isActive
    && row.systemKey === null
    && (row.type === 'expense' || row.type === 'asset')
    && row.code !== PAYABLES_ACCOUNT_CODES.inputTax;
  if (!usable) {
    throw new DomainError('VALIDATION_ERROR', 'Choose an active expense or stock account.', { fieldErrors: { [name]: ['not_an_expense_account'] } });
  }
  return row;
}

/** The event a cost belongs to (Unit 15.6): it must be one of this property's. */
export async function checkEvent(tx: DbExecutor, scope: Scope, eventId: string | null, path: string) {
  if (!eventId) {
    return;
  }
  const [row] = await tx.select({ id: event.id }).from(event).where(and(eq(event.orgId, scope.orgId), eq(event.propertyId, scope.propertyId), eq(event.id, eventId)));
  if (!row) {
    throw new DomainError('NOT_FOUND', 'This event does not exist at this property.', { fieldErrors: { [path]: ['not_found'] } });
  }
}
