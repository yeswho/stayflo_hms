import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { VendorStatement } from '@/features/payables/components/VendorStatement';
import { getVendorStatement } from '@/features/payables/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';
import { marketOf, MARKETS } from '@/utils/markets';

type VendorStatementPageProps = { params: Promise<{ locale: string; propertySlug: string; vendorId: string }> };

export async function generateMetadata(props: VendorStatementPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Payables' });

  return { title: t('statement_title') };
}

/** The printable statement of what the hotel owes a vendor (Unit 15.1). Needs payables.read. */
export default async function VendorStatementPage(props: VendorStatementPageProps) {
  const { locale, propertySlug, vendorId } = await props.params;
  setRequestLocale(locale);
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'payables.read') || !z.uuid().safeParse(vendorId).success) {
    notFound();
  }
  const statement = await getVendorStatement(ctx, vendorId);
  if (!statement) {
    notFound();
  }

  return <VendorStatement statement={statement} currency={ctx.currency} taxIdKind={MARKETS[marketOf(ctx.country)].taxId} />;
}
