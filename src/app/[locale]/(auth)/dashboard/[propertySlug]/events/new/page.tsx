import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/PageHeader';
import { createEvent, updateEvent } from '@/features/events/actions';
import { EventForm } from '@/features/events/components/EventForm';
import { getEventFormOptions } from '@/features/events/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type NewEventPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: NewEventPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Events' });

  return { title: t('new_title') };
}

/** A new event, starting as an enquiry (Unit 14.2, FR-27.1). Needs event.manage. */
export default async function NewEventPage(props: NewEventPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Events' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'event.manage')) {
    notFound();
  }
  const options = await getEventFormOptions(ctx);

  return (
    <>
      <PageHeader title={t('new_title')} description={t('new_description')} />
      <EventForm
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        options={options}
        businessDate={ctx.businessDate}
        currency={ctx.currency}
        event={null}
        actions={{ create: createEvent, update: updateEvent }}
        canDiscountMore={can(ctx, 'event.discount')}
      />
    </>
  );
}
