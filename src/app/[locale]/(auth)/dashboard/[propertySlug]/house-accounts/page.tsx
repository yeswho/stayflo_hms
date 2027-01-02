import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { createHouseAccount } from '@/features/folio/actions';
import { HouseAccounts } from '@/features/folio/components/HouseAccounts';
import { getHouseAccounts } from '@/features/folio/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type HouseAccountsPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: HouseAccountsPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'HouseAccounts' });

  return { title: t('title_bar') };
}

/** House accounts (Unit 4.2, FR-10.6). Needs folio.read; opening one needs folio.post. */
export default async function HouseAccountsPage(props: HouseAccountsPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'HouseAccounts' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'folio.read')) {
    notFound();
  }

  return (
    <>
      <PageHeader help={<PageGuide page="houseAccounts" />} title={t('title_bar')} description={t('title_bar_description')} />
      <HouseAccounts
        accounts={await getHouseAccounts(ctx)}
        currency={ctx.currency}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        can={{ create: can(ctx, 'folio.post') }}
        create={createHouseAccount}
      />
    </>
  );
}
