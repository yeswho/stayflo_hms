import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { GuestMenu, GuestMenuUnavailable } from '@/features/restaurant/components/GuestMenu';
import { getGuestMenu } from '@/features/restaurant/queries';

// The room QR code's page (Unit 5.3, FR-20.3, ADR-026). Public: outside the Clerk routes in proxy.ts.
// The token is resolved through stayflo_resolve_room_qr; everything else is read under RLS for its org.

// Always rendered per request: a replaced code or a checkout must take effect at once
export const dynamic = 'force-dynamic';

type GuestMenuPageProps = { params: Promise<{ locale: string; token: string }> };

export async function generateMetadata(props: GuestMenuPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'GuestMenu' });
  // The token is a bearer secret: keep it out of search engines and other sites' referrer logs
  return { title: t('meta_title'), robots: { index: false, follow: false }, referrer: 'no-referrer' };
}

export default async function GuestMenuPage(props: GuestMenuPageProps) {
  const { locale, token } = await props.params;
  setRequestLocale(locale);
  const menu = await getGuestMenu(token);
  if (!menu) {
    return <GuestMenuUnavailable />;
  }
  return <GuestMenu menu={menu} token={token} locale={locale === 'ne' ? 'ne' : 'en'} />;
}
