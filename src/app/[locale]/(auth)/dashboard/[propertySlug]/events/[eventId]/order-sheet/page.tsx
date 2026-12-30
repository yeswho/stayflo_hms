import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { EventOrderSheet } from '@/features/events/components/EventPaperwork';
import { getEvent, getVenues } from '@/features/events/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type OrderSheetPageProps = { params: Promise<{ locale: string; propertySlug: string; eventId: string }> };

export async function generateMetadata(props: OrderSheetPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Events' });

  return { title: t('order_sheet_title') };
}

/**
 * The event order sheet for the kitchen and banquet team (Unit 14.4, FR-27.4): each day's sessions, venues,
 * layouts, headcounts and meals, the extras and the special requests. Needs event.read.
 */
export default async function OrderSheetPage(props: OrderSheetPageProps) {
  const { locale, propertySlug, eventId } = await props.params;
  setRequestLocale(locale);
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'event.read') || !z.uuid().safeParse(eventId).success) {
    notFound();
  }
  const [event, venues] = await Promise.all([getEvent(ctx, eventId), getVenues(ctx)]);
  if (!event) {
    notFound();
  }

  return <EventOrderSheet hotel={ctx.propertyName} calendar={ctx.fiscalCalendar} event={event} venues={venues} />;
}
