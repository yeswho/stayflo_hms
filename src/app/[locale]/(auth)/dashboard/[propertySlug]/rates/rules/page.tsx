import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { deletePricingRule, previewPricingRule, savePricingRule, setPricingLimits, setPricingRuleActive } from '@/features/rates/actions';
import { PricingRulesManager } from '@/features/rates/components/PricingRulesManager';
import { getPricingRules } from '@/features/rates/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type PricingRulesPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: PricingRulesPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'PricingRules' });
  return { title: t('title') };
}

/** Dynamic pricing rules (Unit 12.3, FR-24.3). Read: rates.read; edit: rates.manage. */
export default async function PricingRulesPage(props: PricingRulesPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'PricingRules' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'rates.read')) {
    notFound();
  }
  const data = await getPricingRules(ctx);
  const canEdit = can(ctx, 'rates.manage');

  return (
    <>
      <PageHeader help={<PageGuide page="pricingRules" />} title={t('title')} description={canEdit ? t('description') : t('read_only_description')} />
      <PricingRulesManager
        data={data}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        currency={ctx.currency}
        actions={canEdit ? { save: savePricingRule, setActive: setPricingRuleActive, remove: deletePricingRule, setLimits: setPricingLimits } : null}
        preview={previewPricingRule.bind(null, ctx.propertySlug)}
      />
    </>
  );
}
