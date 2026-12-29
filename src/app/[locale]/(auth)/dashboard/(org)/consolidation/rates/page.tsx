import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/PageHeader';
import { deleteFxRate, fetchNrbRates, saveFxRate, saveGroupSettings } from '@/features/consolidation/actions';
import { FxRates } from '@/features/consolidation/components/FxRates';
import { getFxSetup } from '@/features/consolidation/queries';
import { Link } from '@/libs/I18nNavigation';
import { can } from '@/server/rbac';
import { requireOrgContext } from '@/server/tenant';
import { dateInTimeZone } from '@/utils/BusinessDate';

type FxRatesPageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata(props: FxRatesPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'FxRates' });

  return { title: t('title_bar') };
}

/** The group's reporting currency and exchange rates (Unit 11.4). Needs group.fx.manage (the org admin's). */
export default async function FxRatesPage(props: FxRatesPageProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'FxRates' });
  const ctx = await requireOrgContext();
  if (!can(ctx, 'group.fx.manage')) {
    notFound();
  }
  // NRB's days, and the default date of a new rate, are Kathmandu's
  const setup = await getFxSetup(ctx, dateInTimeZone(new Date(), 'Asia/Kathmandu'));

  return (
    <>
      <PageHeader title={t('title_bar')} description={t('title_bar_description')} />
      <Link
        href="/dashboard/consolidation"
        className="
          text-sm text-muted-foreground underline-offset-4
          hover:text-foreground hover:underline
        "
      >
        {t('back')}
      </Link>
      <div className="mt-4">
        <FxRates setup={setup} actions={{ saveSettings: saveGroupSettings, saveRate: saveFxRate, deleteRate: deleteFxRate, fetchNrb: fetchNrbRates }} />
      </div>
    </>
  );
}
