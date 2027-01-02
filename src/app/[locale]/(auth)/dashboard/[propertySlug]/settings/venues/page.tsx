import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { createEquipmentItem, createVenue, setEquipmentItemActive, setVenueActive, updateEquipmentItem, updateEventSettings, updateVenue } from '@/features/events/actions';
import { EquipmentManager } from '@/features/events/components/EquipmentManager';
import { EventTermsForm } from '@/features/events/components/EventTermsForm';
import { VenuesManager } from '@/features/events/components/VenuesManager';
import { getEquipmentItems, getEventTerms, getVenueSetup } from '@/features/events/queries';
import { createTicket } from '@/features/maintenance/actions';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type VenuesPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: VenuesPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Venues' });

  return { title: t('title_bar') };
}

/**
 * Settings → Venues (Units 14.2–14.3 and 15.6, FR-27.1, FR-27.3, FR-28.6): the venues with their equipment and
 * open faults, the equipment shared between venues, and the property's event terms. Anyone who books or sees events can read them; inventory.manage edits venues,
 * maintenance.create reports a fault in one, property.settings.manage edits the terms.
 */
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
      <PageHeader help={<PageGuide page="venues" />} title={t('title_bar')} description={edit ? t('title_bar_description') : t('read_only_description')} />
      <VenuesManager
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        venues={await getVenueSetup(ctx)}
        currency={ctx.currency}
        actions={edit ? { create: createVenue, update: updateVenue, setActive: setVenueActive } : null}
        reportFault={can(ctx, 'maintenance.create') ? createTicket : null}
      />
      <EquipmentManager
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        items={await getEquipmentItems(ctx)}
        actions={edit ? { create: createEquipmentItem, update: updateEquipmentItem, setActive: setEquipmentItemActive } : null}
      />
      <EventTermsForm
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        terms={await getEventTerms(ctx)}
        currency={ctx.currency}
        save={can(ctx, 'property.settings.manage') ? updateEventSettings : null}
      />
    </>
  );
}
