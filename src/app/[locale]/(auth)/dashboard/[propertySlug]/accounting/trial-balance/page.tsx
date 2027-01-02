import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import * as z from 'zod';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { postJournal } from '@/features/accounting/actions';
import { TrialBalance } from '@/features/accounting/components/TrialBalance';
import { getTrialBalance } from '@/features/accounting/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type TrialBalancePageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
  searchParams: Promise<{ asOf?: string | string[] }>;
};

export async function generateMetadata(props: TrialBalancePageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'TrialBalance' });

  return { title: t('title_bar') };
}

/** The trial balance (FR-12.3, Unit 4.7): accounting.read; posting to the journal needs accounting.manage. */
export default async function TrialBalancePage(props: TrialBalancePageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'TrialBalance' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'accounting.read')) {
    notFound();
  }
  const { asOf } = await props.searchParams;
  // As of the business date unless a valid earlier date is asked for
  const date: string = z.iso.date().safeParse(asOf).success && (asOf as string) <= ctx.businessDate ? asOf as string : ctx.businessDate;

  return (
    <>
      <PageHeader help={<PageGuide page="trialBalance" />} title={t('title_bar')} description={t('title_bar_description')} />
      <TrialBalance
        data={await getTrialBalance(ctx, date)}
        businessDate={ctx.businessDate}
        currency={ctx.currency}
        calendar={ctx.fiscalCalendar}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        post={can(ctx, 'accounting.manage') ? postJournal : null}
      />
    </>
  );
}
