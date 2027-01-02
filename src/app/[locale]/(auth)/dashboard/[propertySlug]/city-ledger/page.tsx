import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { saveCompanyAccount } from '@/features/city-ledger/actions';
import { CompanyAccounts } from '@/features/city-ledger/components/CompanyAccounts';
import { getCompanyAccounts } from '@/features/city-ledger/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type CityLedgerPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: CityLedgerPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'CityLedger' });

  return { title: t('title_bar') };
}

/** The city ledger (Unit 11.3, FR-23.3). Needs city_ledger.read; new accounts need city_ledger.manage. */
export default async function CityLedgerPage(props: CityLedgerPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'CityLedger' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'city_ledger.read')) {
    notFound();
  }
  const { accounts, aging } = await getCompanyAccounts(ctx);

  return (
    <>
      <PageHeader help={<PageGuide page="cityLedger" />} title={t('title_bar')} description={t('title_bar_description')} />
      <CompanyAccounts
        accounts={accounts}
        aging={aging}
        currency={ctx.currency}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        save={can(ctx, 'city_ledger.manage') ? saveCompanyAccount : null}
      />
    </>
  );
}
