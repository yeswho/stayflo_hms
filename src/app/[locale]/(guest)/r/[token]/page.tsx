import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { GuestMenu, GuestMenuUnavailable } from '@/features/restaurant/components/GuestMenu';
import { cancelGuestOrder, placeGuestOrder, verifyGuestStay } from '@/features/restaurant/guest-actions';
import { getGuestMenu, getGuestSession } from '@/features/restaurant/queries';

// The room QR code's page (Units 5.3 and 5.5, FR-20.3, FR-20.4, ADR-026). Public: outside the Clerk routes in proxy.ts.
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
  const [menu, session] = await Promise.all([getGuestMenu(token), getGuestSession(token)]);
  if (!menu || !session) {
    return <GuestMenuUnavailable />;
  }
  return (
    <GuestMenu
      menu={menu}
      token={token}
      locale={locale === 'ne' ? 'ne' : 'en'}
      ordering={{ ...session, actions: { verify: verifyGuestStay, place: placeGuestOrder, cancel: cancelGuestOrder } }}
    />
  );
}
