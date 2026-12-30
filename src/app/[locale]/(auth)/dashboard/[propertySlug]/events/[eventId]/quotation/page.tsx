import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { EventQuotation } from '@/features/events/components/EventPaperwork';
import { getEventQuotation, getVenues } from '@/features/events/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type QuotationPageProps = { params: Promise<{ locale: string; propertySlug: string; eventId: string }> };

export async function generateMetadata(props: QuotationPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Events' });

  return { title: t('quotation_title') };
}

/**
 * The event's quotation for the organiser (FR-27.2): every charge, the discounts, service charge, VAT and the
 * total as saved, printed or saved as a PDF. Needs event.read.
 */
export default async function QuotationPage(props: QuotationPageProps) {
  const { locale, propertySlug, eventId } = await props.params;
  setRequestLocale(locale);
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'event.read') || !z.uuid().safeParse(eventId).success) {
    notFound();
  }
  const [quotation, venues] = await Promise.all([getEventQuotation(ctx, eventId), getVenues(ctx)]);
  if (!quotation) {
    notFound();
  }

  return <EventQuotation {...quotation} venues={venues} calendar={ctx.fiscalCalendar} currency={ctx.currency} />;
}
