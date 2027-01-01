import type { DbExecutor } from '@/server/db';
import { and, eq, inArray } from 'drizzle-orm';
import { account } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import 'server-only';

// The accounts stores journal to (Unit 15.4, ADR-043), found by their template codes like payables' accounts:
// 1300 Inventory (an asset) holds what the stores are worth, 3000 Owner's equity takes opening stock.

type Scope = { orgId: string; propertyId: string };

const STORES_ACCOUNT_CODES = { inventory: '1300', equity: '3000' } as const;

/** Inventory and Owner's equity, active and of the right type; refuses a chart of accounts without Inventory. */
export async function storesAccounts(tx: DbExecutor, scope: Scope): Promise<{ inventory: string; equity: string | null }> {
  const rows = await tx
    .select({ id: account.id, code: account.code, type: account.type })
    .from(account)
    .where(and(eq(account.orgId, scope.orgId), eq(account.propertyId, scope.propertyId), eq(account.isActive, true), inArray(account.code, Object.values(STORES_ACCOUNT_CODES))));
  const inventory = rows.find(row => row.code === STORES_ACCOUNT_CODES.inventory && row.type === 'asset');
  if (!inventory) {
    throw new DomainError('CONFLICT', `The chart of accounts has no active inventory account ${STORES_ACCOUNT_CODES.inventory}.`, { fieldErrors: { accounts: ['not_set_up', STORES_ACCOUNT_CODES.inventory] } });
  }
  const equity = rows.find(row => row.code === STORES_ACCOUNT_CODES.equity && row.type === 'equity');
  return { inventory: inventory.id, equity: equity?.id ?? null };
}

/** The Inventory account a bill line receiving stock is charged to (Unit 15.4). */
export async function inventoryAccount(tx: DbExecutor, scope: Scope): Promise<string> {
  return (await storesAccounts(tx, scope)).inventory;
}

type Pair = { debit: string; credit: string; amountMinor: bigint };

/**
 * Journal lines from debit/credit pairs, netted per account: an issue of rice and oil from one store is one
 * credit to Inventory. Pairs with nothing on them drop out; no lines means nothing to journal.
 */
export function nettedLines(pairs: readonly Pair[]) {
  const net = new Map<string, bigint>();
  for (const pair of pairs) {
    net.set(pair.debit, (net.get(pair.debit) ?? 0n) + pair.amountMinor);
    net.set(pair.credit, (net.get(pair.credit) ?? 0n) - pair.amountMinor);
  }
  return [...net]
    .filter(([, amount]) => amount !== 0n)
    .map(([accountId, amount]) => ({ accountId, debitMinor: amount > 0n ? amount : 0n, creditMinor: amount < 0n ? -amount : 0n }));
}
