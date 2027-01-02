import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { closeRequisition, issueRequisition, requestStock, withdrawRequisition } from '@/features/stores/actions';
import { Requisitions } from '@/features/stores/components/Requisitions';
import { getRequisitions } from '@/features/stores/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type RequestsPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: RequestsPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Requisitions' });

  return { title: t('title') };
}

/**
 * Restaurant & kitchen → Stock requests (Unit 15.5, FR-28.5): stores.request to ask a store and withdraw your
 * own request; stores.issue to issue requests, in full or in part, and close them.
 */
export default async function RequestsPage(props: RequestsPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Requisitions' });
  const ctx = await requireTenantPage(propertySlug);
  const asker = can(ctx, 'stores.request');
  const issuer = can(ctx, 'stores.issue');
  if (!asker && !issuer) {
    notFound();
  }

  return (
    <>
      <PageHeader help={<PageGuide page="requisitions" />} title={t('title')} description={issuer ? t('description_issuer') : t('description_asker')} />
      <Requisitions
        view={await getRequisitions(ctx)}
        timezone={ctx.timezone}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        request={asker ? requestStock : null}
        withdraw={asker ? withdrawRequisition : null}
        issue={issuer ? issueRequisition : null}
        close={issuer ? closeRequisition : null}
      />
    </>
  );
}
