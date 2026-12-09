import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { changeTaxRate, createAccount, createChargeCode, createTaxCode, seedAccountingDefaults, updateAccount, updateChargeCode, updateTaxCode } from '@/features/accounting/actions';
import { AccountingSettings } from '@/features/accounting/components/AccountingSettings';
import { getAccountingSetup } from '@/features/accounting/queries';
import { TitleBar } from '@/features/dashboard/TitleBar';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type AccountingPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: AccountingPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'AccountingSettings' });

  return { title: t('title_bar') };
}

/** Charge codes, taxes and the chart of accounts (Unit 4.1). accounting.read to see, accounting.manage to edit. */
export default async function AccountingPage(props: AccountingPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'AccountingSettings' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'accounting.read')) {
    notFound();
  }
  const canEdit = can(ctx, 'accounting.manage');

  return (
    <>
      <TitleBar title={t('title_bar')} description={canEdit ? t('title_bar_description') : t('read_only_description')} />
      <AccountingSettings
        setup={await getAccountingSetup(ctx)}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        currency={ctx.currency}
        businessDate={ctx.businessDate}
        actions={canEdit
          ? { seed: seedAccountingDefaults, createAccount, updateAccount, createChargeCode, updateChargeCode, createTaxCode, updateTaxCode, changeTaxRate }
          : undefined}
      />
    </>
  );
}
