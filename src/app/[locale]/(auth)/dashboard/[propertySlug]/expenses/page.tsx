import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import * as z from 'zod';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { decideExpense, openReceipt, recordExpense, requestReceiptUpload, reverseExpense } from '@/features/payables/actions';
import { Expenses } from '@/features/payables/components/Expenses';
import { getExpenses } from '@/features/payables/queries';
import { can } from '@/server/rbac';
import { storageConfigured } from '@/server/storage';
import { requireTenantPage } from '@/server/tenant';

type ExpensesPageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
  searchParams: Promise<{ date?: string | string[] }>;
};

export async function generateMetadata(props: ExpensesPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Expenses' });

  return { title: t('title') };
}

/** Quick expenses and their approval (Unit 15.2, FR-28.2): expense.record to see and record, expense.approve to decide. */
export default async function ExpensesPage(props: ExpensesPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Expenses' });
  const ctx = await requireTenantPage(propertySlug);
  const recorder = can(ctx, 'expense.record');
  const approver = can(ctx, 'expense.approve');
  if (!recorder && !approver) {
    notFound();
  }
  const { date: asked } = await props.searchParams;
  // The business date unless a valid earlier day is asked for
  const date = z.iso.date().safeParse(asked).success && (asked as string) <= ctx.businessDate ? asked as string : ctx.businessDate;

  return (
    <>
      <PageHeader help={<PageGuide page="expenses" />} title={t('title')} description={t('title_description')} />
      <Expenses
        view={await getExpenses(ctx, date)}
        businessDate={ctx.businessDate}
        currency={ctx.currency}
        timezone={ctx.timezone}
        userId={ctx.userId}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        canApprove={approver}
        record={recorder ? recordExpense : null}
        decide={approver ? decideExpense : null}
        reverse={recorder ? reverseExpense : null}
        requestUpload={recorder && (await storageConfigured()) ? requestReceiptUpload : null}
        openReceipt={openReceipt}
      />
    </>
  );
}
