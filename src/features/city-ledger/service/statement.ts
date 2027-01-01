import type { StatementData } from '../document';
import type { DbExecutor } from '@/server/db';
import { and, desc, eq, gte, lte } from 'drizzle-orm';
import { loadPrintBranding } from '@/features/tenancy';
import { property } from '@/models/Schema';
import { agingOf } from '@/utils/aging';
import { addDays } from '@/utils/BusinessDate';
import { marketOf, MARKETS } from '@/utils/markets';
import { arPayment, companyAccount } from '../schema';
import { itemsOf } from './ledger';
import 'server-only';

// A company account's statement as of a business date (Unit 11.3): its open items with their age, the
// aging summary and the payments of the last 90 days. For the print view and the emailed PDF.

type Scope = { orgId: string; propertyId: string };

/** The payments a statement lists: those of the 90 days up to its date. */
const PAYMENT_DAYS = 90;

export async function loadStatement(tx: DbExecutor, scope: Scope, companyAccountId: string, asOf: string) {
  const [company] = await tx
    .select()
    .from(companyAccount)
    .where(and(eq(companyAccount.orgId, scope.orgId), eq(companyAccount.propertyId, scope.propertyId), eq(companyAccount.id, companyAccountId)));
  if (!company) {
    return null;
  }
  const [hotel] = await tx
    .select({ name: property.name, taxId: property.taxId, address: property.address, country: property.country, currency: property.currency })
    .from(property)
    .where(and(eq(property.orgId, scope.orgId), eq(property.id, scope.propertyId)));
  const items = await itemsOf(tx, scope, company.id, { asOf, openOnly: true });
  const payments = await tx
    .select({ date: arPayment.businessDate, method: arPayment.method, reference: arPayment.reference, amountMinor: arPayment.amountMinor })
    .from(arPayment)
    .where(and(eq(arPayment.orgId, scope.orgId), eq(arPayment.propertyId, scope.propertyId), eq(arPayment.companyAccountId, company.id), gte(arPayment.businessDate, addDays(asOf, -PAYMENT_DAYS)), lte(arPayment.businessDate, asOf)))
    .orderBy(desc(arPayment.businessDate), desc(arPayment.createdAt));
  const aging = agingOf(items, asOf);
  const address = hotel?.address ? [hotel.address.line1, hotel.address.line2, hotel.address.city, hotel.address.district].filter(Boolean).join(', ') : '';
  const data: StatementData = {
    asOf,
    currency: hotel?.currency ?? 'NPR',
    seller: { name: hotel?.name ?? '', address: address || null, taxId: hotel?.taxId ?? null, taxIdKind: MARKETS[marketOf(hotel?.country ?? 'NP')].taxId },
    account: { name: company.name, taxId: company.taxId, address: company.address, contactName: company.contactName, paymentTermsDays: company.paymentTermsDays },
    items: items.map(item => ({ date: item.businessDate, dueDate: item.dueDate, description: item.description, amountMinor: item.amountMinor.toString(), openMinor: item.openMinor.toString(), creditMinor: item.creditMinor.toString() })),
    commissionMinor: items.reduce((sum, item) => sum + item.creditMinor, 0n).toString(),
    payments: payments.map(p => ({ date: p.date, method: p.method, reference: p.reference, amountMinor: p.amountMinor.toString() })),
    aging: { days_0_30: aging.days_0_30.toString(), days_31_60: aging.days_31_60.toString(), days_61_90: aging.days_61_90.toString(), days_90_plus: aging.days_90_plus.toString(), total: aging.total.toString() },
  };
  const branding = await loadPrintBranding(tx, scope.orgId);
  return { data, branding, email: company.email };
}
