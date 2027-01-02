import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { createRatePlan, setRatePlanActive, updateRatePlan } from '@/features/rates/actions';
import { RatePlansManager } from '@/features/rates/components/RatePlansManager';
import { getRatePlans } from '@/features/rates/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type RatePlansPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: RatePlansPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'RatePlansPage' });

  return { title: t('title_bar') };
}

/** Rate plans and how they derive from each other (Unit 1.3). Read: rates.read; edit: rates.manage. */
export default async function RatePlansPage(props: RatePlansPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'RatePlansPage' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'rates.read')) {
    notFound();
  }
  const { plans, currency } = await getRatePlans(ctx);
  const canEdit = can(ctx, 'rates.manage');

  return (
    <>
      <PageHeader help={<PageGuide page="ratePlans" />} title={t('title_bar')} description={canEdit ? t('title_bar_description') : t('read_only_description')} />
      <RatePlansManager
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        plans={plans}
        currency={currency}
        actions={canEdit ? { createRatePlan, updateRatePlan, setRatePlanActive } : undefined}
      />
    </>
  );
}
