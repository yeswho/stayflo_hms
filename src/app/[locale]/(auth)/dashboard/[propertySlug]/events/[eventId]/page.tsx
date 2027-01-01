import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageHeader } from '@/components/PageHeader';
import { buttonVariants } from '@/components/ui/buttonVariants';
import { closeEvent, createEvent, importEventAttendees, linkEventGroup, saveEventAttendees, setEventStatus, updateEvent } from '@/features/events/actions';
import { AttendeesSection } from '@/features/events/components/AttendeesSection';
import { EventCosts } from '@/features/events/components/EventCosts';
import { EventEstimate } from '@/features/events/components/EventEstimate';
import { EventForm } from '@/features/events/components/EventForm';
import { EventStatusBar } from '@/features/events/components/EventStatusBar';
import { EventWarnings } from '@/features/events/components/EventWarnings';
import { GroupLinkSection } from '@/features/events/components/GroupLinkSection';
import { OPEN_STATUSES } from '@/features/events/model';
import { getEvent, getEventCosts, getEventFormOptions, getLinkableGroups } from '@/features/events/queries';
import { Link } from '@/libs/I18nNavigation';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type EventPageProps = { params: Promise<{ locale: string; propertySlug: string; eventId: string }> };

export async function generateMetadata(props: EventPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Events' });

  return { title: t('title_bar') };
}

/**
 * The one event screen (Units 14.2–14.4 and 15.6, FR-27.1–27.4, FR-28.6): status, warnings, the estimate and the event's
 * account, its costs and margin (payables.read), every field, the guest list, the group block of its overnight guests and its printed sheets.
 * Needs event.read; editing, cancelling, closing, the guest list and the group link need event.manage.
 */
export default async function EventPage(props: EventPageProps) {
  const { locale, propertySlug, eventId } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Events' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'event.read') || !z.uuid().safeParse(eventId).success) {
    notFound();
  }
  const [event, options] = await Promise.all([getEvent(ctx, eventId), getEventFormOptions(ctx, eventId)]);
  if (!event) {
    notFound();
  }
  const manage = can(ctx, 'event.manage');
  const editable = manage && (OPEN_STATUSES as readonly string[]).includes(event.status);
  const ended = event.status === 'cancelled' || event.status === 'lost';
  const property = { propertySlug: ctx.propertySlug, propertyId: ctx.propertyId };
  const linkable = manage && !ended && !event.group && can(ctx, 'group_block.read') ? await getLinkableGroups(ctx, event.id) : [];
  const base = `/dashboard/${ctx.propertySlug}/events/${event.id}`;
  // Unit 15.6: what the event cost and its margin, for those who read payables
  const costs = can(ctx, 'payables.read') ? await getEventCosts(ctx, event.id) : null;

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
        actions={(
          <>
            {!ended && <Link href={`${base}/quotation`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>{t('print_quotation')}</Link>}
            <Link href={`${base}/order-sheet`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>{t('print_order_sheet')}</Link>
            {event.attendees.length > 0 && <Link href={`${base}/attendance`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>{t('print_attendance')}</Link>}
          </>
        )}
      />
      <EventStatusBar
        property={property}
        event={event}
        businessDate={ctx.businessDate}
        currency={ctx.currency}
        setStatus={manage ? setEventStatus : null}
        close={manage ? closeEvent : null}
        canWaive={can(ctx, 'event.discount')}
      />
      <EventWarnings warnings={event.warnings} />
      <EventEstimate event={event} propertySlug={ctx.propertySlug} currency={ctx.currency} canOpenAccount={can(ctx, 'folio.read')} />
      {costs && <EventCosts costs={costs} currency={ctx.currency} />}
      <EventForm
        key={event.version}
        property={property}
        options={options}
        businessDate={ctx.businessDate}
        currency={ctx.currency}
        event={event}
        actions={editable ? { create: createEvent, update: updateEvent } : null}
        canDiscountMore={can(ctx, 'event.discount')}
      />
      <div className="mt-10">
        <AttendeesSection property={property} eventId={event.id} attendees={event.attendees} actions={manage && !ended ? { save: saveEventAttendees, import: importEventAttendees } : null} />
        <GroupLinkSection
          property={property}
          event={event}
          choices={linkable}
          link={manage && !ended ? linkEventGroup : null}
          canStart={can(ctx, 'group_block.manage') && event.status !== 'completed'}
          canOpen={can(ctx, 'group_block.read')}
        />
      </div>
    </>
  );
}
