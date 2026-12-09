import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import type { TenantContext } from '@/server/tenant';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createPgTestPool, TEST_PG_URL } from '@tests/support/db';
import { asc, eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import * as schema from '@/models/Schema';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { fiscalYearOf } from '@/utils/fiscal-year';
import { issueInvoice } from './service/invoices';

// Unit 4.8 on real Postgres (PRD FR-13.1 AC, ADR-013): invoices issued at the same moment get consecutive
// numbers with no gaps or duplicates, and issues that roll back give their numbers back.
const h = vi.hoisted(() => ({ db: undefined as unknown as NodePgDatabase<typeof schema> }));

vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.db, fn),
}));

const TODAY = '2026-12-07';
const ISSUED = 12;
const ROLLED_BACK = 4;

describe.skipIf(!TEST_PG_URL)('concurrent invoice numbering (real Postgres)', () => {
  const orgId = `org_pg_${crypto.randomUUID().replaceAll('-', '')}`;
  const folios: string[] = [];
  let ctx: TenantContext;
  let pool: Pool;

  beforeAll(async () => {
    pool = await createPgTestPool({ max: ISSUED + ROLLED_BACK });
    h.db = drizzle({ client: pool, schema });
    await systemTransaction(h.db, async (tx) => {
      await tx.insert(schema.organization).values({ id: orgId, name: 'PG', clerkUpdatedAt: 0 });
      const [p] = await tx.insert(schema.property).values({ orgId, slug: 'pokhara', name: 'Pokhara', currentBusinessDate: TODAY }).returning({ id: schema.property.id });
      const scope = { orgId, propertyId: p!.id };
      await seedAccounting(tx, scope);
      const [food] = await tx.select({ id: schema.chargeCode.id }).from(schema.chargeCode).where(eq(schema.chargeCode.propertyId, scope.propertyId)).limit(1);
      const windows = await tx.insert(schema.folio).values(Array.from({ length: ISSUED + ROLLED_BACK }, (_, i) => ({ orgId, propertyId: scope.propertyId, payeeType: 'company' as const, payeeName: `Company ${i}` }))).returning({ id: schema.folio.id });
      folios.push(...windows.map(w => w.id));
      await tx.insert(schema.folioPosting).values(folios.map(folioId => ({ orgId, propertyId: scope.propertyId, folioId, businessDate: TODAY, kind: 'charge' as const, chargeCodeId: food!.id, unitAmountMinor: 100_00n, amountMinor: 100_00n, currency: 'NPR', description: 'Charge', createdBy: 'seed' })));
      ctx = { ...scope, userId: 'user_pg', propertySlug: 'pokhara', propertyName: 'Pokhara', businessDate: TODAY, currency: 'NPR', fiscalCalendar: 'nepal' } as TenantContext;
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('numbers invoices issued at once 1…n, and rolled-back issues use none', async () => {
    const results = await Promise.allSettled(folios.map((folioId, i) =>
      tenantTransaction(h.db, { orgId }, async (tx) => {
        const issued = await issueInvoice(ctx, tx, { folioId, buyerName: null, buyerPan: null }, async () => {});
        if (i >= ISSUED) {
          throw new Error('rolled back');
        }
        return issued;
      })));

    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(ISSUED);

    const rows = await systemTransaction(h.db, tx => tx.select({ number: schema.invoice.number, fy: schema.invoice.fiscalYear }).from(schema.invoice).where(eq(schema.invoice.orgId, orgId)).orderBy(asc(schema.invoice.number)));

    expect(rows.map(r => r.number)).toEqual(Array.from({ length: ISSUED }, (_, i) => i + 1));
    expect(new Set(rows.map(r => r.fy))).toEqual(new Set([fiscalYearOf('nepal', TODAY).label]));

    const [sequence] = await systemTransaction(h.db, tx => tx.select({ nextNo: schema.invoiceSequence.nextNo }).from(schema.invoiceSequence).where(eq(schema.invoiceSequence.orgId, orgId)));

    expect(sequence).toEqual({ nextNo: ISSUED + 1 });
  });
});
