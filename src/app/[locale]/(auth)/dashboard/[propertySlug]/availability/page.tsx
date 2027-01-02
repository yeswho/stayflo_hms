import type { Metadata } from 'next';
import type { AvailabilityQuery } from '@/features/rates/components/AvailabilityPanel';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { horizonEnd } from '@/features/inventory';
import { AvailabilityManager } from '@/features/rates/components/AvailabilityManager';
import { AvailabilitySearchInput } from '@/features/rates/model';
import { searchAvailability } from '@/features/rates/searchAvailability';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';
import { addDays } from '@/utils/BusinessDate';

type AvailabilityPageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
  searchParams: Promise<Partial<Record<keyof AvailabilityQuery, string | string[]>>>;
};

export async function generateMetadata(props: AvailabilityPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'AvailabilityPage' });

  return { title: t('title_bar') };
}

const one = (value: string | string[] | undefined) => (typeof value === 'string' ? value : undefined);

/** Rooms left and prices for a stay (Unit 1.5, FR-4.5). Anyone who can read rates, front desk included. */
export default async function AvailabilityPage(props: AvailabilityPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'AvailabilityPage' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'rates.read')) {
    notFound();
  }
  const params = await props.searchParams;
  // Without a search, tonight for two adults
  const query: AvailabilityQuery = {
    arrival: one(params.arrival) ?? ctx.businessDate,
    departure: one(params.departure) ?? addDays(one(params.arrival) ?? ctx.businessDate, 1),
    adults: one(params.adults) ?? '2',
    children: one(params.children) ?? '0',
  };
  const parsed = AvailabilitySearchInput.safeParse(query);
  const result = parsed.success ? await searchAvailability(ctx, parsed.data) : null;

  return (
    <>
      <PageHeader help={<PageGuide page="availability" />} title={t('title_bar')} description={t('title_bar_description')} />
      {!parsed.success && <p className="mb-4 text-sm">{t('invalid_url')}</p>}
      <AvailabilityManager
        propertySlug={ctx.propertySlug}
        query={query}
        result={result}
        businessDate={ctx.businessDate}
        horizonEnd={horizonEnd(ctx.businessDate)}
        calendar={ctx.fiscalCalendar}
      />
    </>
  );
}
