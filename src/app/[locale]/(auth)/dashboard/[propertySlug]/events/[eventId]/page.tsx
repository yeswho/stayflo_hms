import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageHeader } from '@/components/PageHeader';
import { createEvent, setEventStatus, updateEvent } from '@/features/events/actions';
import { EventForm } from '@/features/events/components/EventForm';
import { EventStatusBar } from '@/features/events/components/EventStatusBar';
import { EventWarnings } from '@/features/events/components/EventWarnings';
import { OPEN_STATUSES } from '@/features/events/model';
import { getEvent, getEventFormOptions } from '@/features/events/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type EventPageProps = { params: Promise<{ locale: string; propertySlug: string; eventId: string }> };

export async function generateMetadata(props: EventPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Events' });

  return { title: t('title_bar') };
}

/** The one event screen (Unit 14.2, FR-27.1): status, warnings and every field. Needs event.read; editing needs event.manage. */
export default async function EventPage(props: EventPageProps) {
  const { locale, propertySlug, eventId } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Events' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'event.read') || !z.uuid().safeParse(eventId).success) {
    notFound();
  }
  const [event, options] = await Promise.all([getEvent(ctx, eventId), getEventFormOptions(ctx)]);
  if (!event) {
    notFound();
  }
  const manage = can(ctx, 'event.manage');
  const editable = manage && (OPEN_STATUSES as readonly string[]).includes(event.status);
  const property = { propertySlug: ctx.propertySlug, propertyId: ctx.propertyId };

  return (
    <>
      <PageHeader
        title={(
          <>
            <span className="num text-muted-foreground">{t('event_no', { no: event.eventNo })}</span>
            {' '}
            {event.fields.name}
          </>
        )}
        description={t(`type_${event.fields.type}`)}
      />
      <EventStatusBar property={property} event={event} businessDate={ctx.businessDate} setStatus={manage ? setEventStatus : null} />
      <EventWarnings warnings={event.warnings} />
      <EventForm
        key={event.version}
        property={property}
        options={options}
        businessDate={ctx.businessDate}
        currency={ctx.currency}
        event={event}
        actions={editable ? { create: createEvent, update: updateEvent } : null}
      />
    </>
  );
}
