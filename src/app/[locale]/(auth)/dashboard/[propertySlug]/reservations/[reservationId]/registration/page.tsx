import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { RegistrationCard } from '@/features/frontdesk/components/RegistrationCard';
import { getRegistrationCard } from '@/features/frontdesk/queries';
import { getBranding } from '@/features/tenancy/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';
import { marketOf, MARKETS } from '@/utils/markets';

type RegistrationCardPageProps = {
  params: Promise<{ locale: string; propertySlug: string; reservationId: string }>;
};

export async function generateMetadata(props: RegistrationCardPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'RegistrationCard' });

  return { title: t('title') };
}

/**
 * The printable registration card of a stay (Unit 2.7, FR-8.2), for a confirmed, in-house or departed
 * guest. Needs frontdesk.checkin or frontdesk.checkout on the property.
 */
export default async function RegistrationCardPage(props: RegistrationCardPageProps) {
  const { locale, propertySlug, reservationId } = await props.params;
  setRequestLocale(locale);
  const ctx = await requireTenantPage(propertySlug);
  if (!(can(ctx, 'frontdesk.checkin') || can(ctx, 'frontdesk.checkout')) || !z.uuid().safeParse(reservationId).success) {
    notFound();
  }
  const card = await getRegistrationCard(ctx, reservationId);
  if (!card || card.status === 'cancelled' || card.status === 'no_show') {
    notFound();
  }

  const branding = await getBranding(ctx);
  return <RegistrationCard card={card} calendar={ctx.fiscalCalendar} taxIdKind={MARKETS[marketOf(ctx.country)].taxId} branding={{ logoUrl: branding.logoUrl, primaryColor: branding.primaryColor }} />;
}
