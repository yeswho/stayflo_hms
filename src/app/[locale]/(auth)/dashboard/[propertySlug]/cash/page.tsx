import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { countCash, transferCash } from '@/features/payables/actions';
import { Cash } from '@/features/payables/components/Cash';
import { getCash } from '@/features/payables/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type CashPageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
};

export async function generateMetadata(props: CashPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Cash' });

  return { title: t('title') };
}

/** The cash drawer (Unit 15.3, FR-28.3): cash.count to count it, cash.transfer for cash to and from the bank. */
export default async function CashPage(props: CashPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Cash' });
  const ctx = await requireTenantPage(propertySlug);
  const counter = can(ctx, 'cash.count');
  const banker = can(ctx, 'cash.transfer');
  if (!counter && !banker) {
    notFound();
  }

  return (
    <>
      <PageHeader help={<PageGuide page="cash" />} title={t('title')} description={t('title_description')} />
      <Cash
        view={await getCash(ctx)}
        currency={ctx.currency}
        timezone={ctx.timezone}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        count={counter ? countCash : null}
        transfer={banker ? transferCash : null}
      />
    </>
  );
}
