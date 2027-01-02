import type { Metadata } from 'next';
import type { CalendarSpan, EventsView } from '@/features/events/components/EventsToolbar';
import type { EventStatus, EventType } from '@/features/events/model';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { buttonVariants } from '@/components/ui/buttonVariants';
import { EventList } from '@/features/events/components/EventList';
import { EventsToolbar } from '@/features/events/components/EventsToolbar';
import { VenueCalendar } from '@/features/events/components/VenueCalendar';
import { EVENT_STATUSES, EVENT_TYPES } from '@/features/events/model';
import { getEvents, getVenueCalendar } from '@/features/events/queries';
import { Link } from '@/libs/I18nNavigation';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type EventsPageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const isoDate = z.iso.date();

export async function generateMetadata(props: EventsPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Events' });

  return { title: t('title_bar') };
}

/** Operations → Events (Unit 14.2, FR-27.1): the venue calendar (a day or a week) and the event list. Needs event.read. */
export default async function EventsPage(props: EventsPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Events' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'event.read')) {
    notFound();
  }
  const query = await props.searchParams;
  const view: EventsView = one(query.view) === 'list' ? 'list' : 'calendar';
  const days: CalendarSpan = one(query.days) === '1' ? 1 : 7;
  const start = isoDate.safeParse(one(query.start)).data ?? ctx.businessDate;
  const status = one(query.status);
  const type = one(query.type);
  const filter = {
    period: one(query.period) === 'past' ? 'past' as const : 'upcoming' as const,
    status: status === 'option_expired' || (EVENT_STATUSES as readonly string[]).includes(status ?? '') ? status as EventStatus | 'option_expired' : null,
    type: (EVENT_TYPES as readonly string[]).includes(type ?? '') ? type as EventType : null,
  };
  const property = { propertySlug: ctx.propertySlug };

  return (
    <>
      <PageHeader
        help={<PageGuide page="events" />}
        title={t('title_bar')}
        description={t('title_bar_description')}
        actions={can(ctx, 'event.manage') && (
          <Link href={`/dashboard/${ctx.propertySlug}/events/new`} className={buttonVariants({ size: 'sm' })}>{t('new_event')}</Link>
        )}
      />
      <EventsToolbar {...property} view={view} start={start} days={days} businessDate={ctx.businessDate} />
      {view === 'calendar'
        ? <VenueCalendar {...property} calendar={await getVenueCalendar(ctx, start, days)} businessDate={ctx.businessDate} canManageVenues={can(ctx, 'inventory.manage')} />
        : <EventList {...property} events={await getEvents(ctx, { period: filter.period, status: filter.status ?? undefined, type: filter.type ?? undefined })} filter={filter} />}
    </>
  );
}
