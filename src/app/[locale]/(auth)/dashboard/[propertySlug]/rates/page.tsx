import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { lockPrices, setPrices, setRestrictions } from '@/features/rates/actions';
import { RateGridManager } from '@/features/rates/components/RateGridManager';
import { getRateGrid, GRID_WINDOWS, latestRateGridStart, rateGridStart } from '@/features/rates/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type RatesPageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
  searchParams: Promise<{ plan?: string | string[]; from?: string | string[]; nights?: string | string[] }>;
};

export async function generateMetadata(props: RatesPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'RateGridPage' });

  return { title: t('title_bar') };
}

const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value : undefined);

/** Prices and restrictions by plan, room type and night (Unit 1.4). Read: rates.read; edit: rates.manage. */
export default async function RatesPage(props: RatesPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'RateGridPage' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'rates.read')) {
    notFound();
  }
  const query = await props.searchParams;
  const nights = GRID_WINDOWS.find(size => String(size) === one(query.nights)) ?? GRID_WINDOWS[0];
  const from = rateGridStart(one(query.from), ctx.businessDate, nights);
  const plan = one(query.plan);
  const grid = await getRateGrid(ctx, { planId: plan && /^[0-9a-f-]{36}$/.test(plan) ? plan : undefined, from, nights });
  const canEdit = can(ctx, 'rates.manage');

  return (
    <>
      <PageHeader help={<PageGuide page="rateGrid" />} title={t('title_bar')} description={canEdit ? t('title_bar_description') : t('read_only_description')} />
      <RateGridManager
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        grid={grid}
        businessDate={ctx.businessDate}
        calendar={ctx.fiscalCalendar}
        latestStart={latestRateGridStart(ctx.businessDate, nights)}
        actions={canEdit ? { setPrices, setRestrictions, lockPrices } : undefined}
      />
    </>
  );
}
