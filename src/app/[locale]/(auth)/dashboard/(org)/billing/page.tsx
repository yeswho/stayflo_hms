import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { PageMessage } from '@/features/dashboard/PageMessage';
import { openBillingPortal, startBillingCheckout } from '@/features/platform/billingActions';
import { getBilling } from '@/features/platform/billingQueries';
import { BillingOverview } from '@/features/platform/components/BillingOverview';
import { can } from '@/server/rbac';
import { requireOrgContext } from '@/server/tenant';

type BillingPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ checkout?: string }>;
};

export async function generateMetadata(props: BillingPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'BillingPage' });

  return { title: t('title_bar') };
}

export default async function BillingPage(props: BillingPageProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'BillingPage' });
  const ctx = await requireOrgContext();
  // Back from Stripe Checkout (Unit 12.4): only says what to tell the owner; the plan changes by webhook
  const { checkout } = await props.searchParams;

  const titleBar = <PageHeader help={<PageGuide page="billing" />} title={t('title_bar')} description={t('title_bar_description')} />;

  if (!can(ctx, 'org.billing.manage')) {
    return (
      <>
        {titleBar}
        <PageMessage
          icon={(
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" strokeLinecap="round" strokeLinejoin="round">
              <path d="M0 0h24v24H0z" stroke="none" />
              <path d="M5 13a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM8 11V7a4 4 0 1 1 8 0v4" />
            </svg>
          )}
          title={t('no_access_title')}
          description={t('no_access_description')}
          button={null}
        />
      </>
    );
  }

  return (
    <>
      {titleBar}
      <BillingOverview
        billing={await getBilling(ctx)}
        actions={{ checkout: startBillingCheckout, portal: openBillingPortal }}
        checkout={checkout === 'success' || checkout === 'cancelled' ? checkout : null}
      />
    </>
  );
}
