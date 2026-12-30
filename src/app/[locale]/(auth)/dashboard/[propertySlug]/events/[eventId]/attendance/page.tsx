import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { AttendanceSheet } from '@/features/events/components/EventPaperwork';
import { getEvent, getVenues } from '@/features/events/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type AttendancePageProps = { params: Promise<{ locale: string; propertySlug: string; eventId: string }> };

export async function generateMetadata(props: AttendancePageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Events' });

  return { title: t('attendance_title') };
}

/**
 * The attendance sheet (Unit 14.4, FR-27.4): one page per day, each guest on the list with their
 * organisation and a space to sign. Needs event.read and a guest list.
 */
export default async function AttendancePage(props: AttendancePageProps) {
  const { locale, propertySlug, eventId } = await props.params;
  setRequestLocale(locale);
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'event.read') || !z.uuid().safeParse(eventId).success) {
    notFound();
  }
  const [event, venues] = await Promise.all([getEvent(ctx, eventId), getVenues(ctx)]);
  if (!event || event.attendees.length === 0) {
    notFound();
  }

  return <AttendanceSheet hotel={ctx.propertyName} calendar={ctx.fiscalCalendar} event={event} venues={venues} />;
}
