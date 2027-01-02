import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { retryCbms, saveCbmsLogin } from '@/features/invoicing/actions';
import { CbmsSettings } from '@/features/invoicing/components/CbmsSettings';
import { getCbmsOverview } from '@/features/invoicing/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';
import { marketOf } from '@/utils/markets';

type IrdPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: IrdPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'CbmsSettings' });

  return { title: t('title_bar') };
}

/** IRD's CBMS for a property in Nepal (Unit 11.1): property.settings.manage; sending again needs invoice.issue. */
export default async function IrdSettingsPage(props: IrdPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'CbmsSettings' });
  const ctx = await requireTenantPage(propertySlug);
  if (marketOf(ctx.country) !== 'NP' || !can(ctx, 'property.settings.manage')) {
    notFound();
  }

  return (
    <>
      <PageHeader help={<PageGuide page="ird" />} title={t('title_bar')} description={t('title_bar_description')} />
      <CbmsSettings
        overview={await getCbmsOverview(ctx)}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        timezone={ctx.timezone}
        currency={ctx.currency}
        retry={can(ctx, 'invoice.issue') ? retryCbms : null}
        saveLogin={saveCbmsLogin}
      />
    </>
  );
}
