import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/PageHeader';
import { createVenue, setVenueActive, updateVenue } from '@/features/events/actions';
import { VenuesManager } from '@/features/events/components/VenuesManager';
import { getVenues } from '@/features/events/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type VenuesPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: VenuesPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Venues' });

  return { title: t('title_bar') };
}

/** Settings → Venues (Unit 14.2, FR-27.1). Anyone who books or sees events can read them; inventory.manage edits. */
export default async function VenuesPage(props: VenuesPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Venues' });
  const ctx = await requireTenantPage(propertySlug);
  const edit = can(ctx, 'inventory.manage');
  if (!edit && !can(ctx, 'event.read')) {
    notFound();
  }

  return (
    <>
      <PageHeader title={t('title_bar')} description={edit ? t('title_bar_description') : t('read_only_description')} />
      <VenuesManager
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        venues={await getVenues(ctx)}
        currency={ctx.currency}
        actions={edit ? { create: createVenue, update: updateVenue, setActive: setVenueActive } : null}
      />
    </>
  );
}
