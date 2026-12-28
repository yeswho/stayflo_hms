import type { Metadata } from 'next';
import type { SiteParams } from '../../site';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { BookingActions } from '@/features/booking/components/BookingActions';
import { policySentence } from '@/features/booking/components/policy';
import { StaySummary } from '@/features/booking/components/StaySummary';
import { cancelWebsiteBooking, checkWebsitePayment, payWebsiteBooking } from '@/features/booking/guest-actions';
import { getBookingByLink } from '@/features/booking/queries';
import { SiteFooter, SiteHeader, SiteRoot } from '@/features/website/components/templates/parts';
import { navSections, wrap } from '@/features/website/components/templates/siteHelpers';
import { cn, getI18nPath } from '@/utils/Helpers';
import { formatMoney } from '@/utils/money';
import { loadPublicSite, siteMetadata } from '../../site';

// A website booking's own page (Unit 10.3), reached by its signed link (the guest's email, or the gateway
// coming back with `?payment=`): what was booked and paid, the payment to finish while the room is held,
// and cancelling within the plan's policy. Private: never indexed, never cached.

type Props = { params: Promise<{ locale: string; site: string; token: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export const dynamic = 'force-dynamic';

const PAYMENT_OUTCOMES = ['succeeded', 'pending', 'failed', 'expired'] as const;

async function load(props: Props) {
  const { token } = await props.params;
  const loaded = await loadPublicSite(props as SiteParams, `/booking/${token}`);
  return { loaded, token };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { loaded, token } = await load(props);
  const t = await getTranslations({ locale: loaded.locale, namespace: 'SiteBooking' });
  return { ...siteMetadata(loaded, `/booking/${token}`, { title: t('booking_title'), index: false }), robots: { index: false, follow: false }, referrer: 'no-referrer' };
}

export default async function SiteBookingPage(props: Props) {
  const { loaded, token } = await load(props);
  setRequestLocale(loaded.locale);
  const booking = await getBookingByLink(loaded.slug, token);
  if (!booking) {
    notFound();
  }
  const t = await getTranslations({ locale: loaded.locale, namespace: 'SiteBooking' });
  const tw = await getTranslations({ locale: loaded.locale, namespace: 'Website' });
  const { site } = loaded;
  const lang = site.language;
  const money = (minor: string) => formatMoney(BigInt(minor), booking.currency, lang);
  const query = await props.searchParams;
  const shown = PAYMENT_OUTCOMES.find(o => o === query.payment);
  const due = BigInt(booking.totalMinor) - BigInt(booking.paidMinor);
  const held = booking.status === 'held';
  const holdUntil = booking.holdExpiresAt
    ? new Intl.DateTimeFormat(lang === 'ne' ? 'ne-NP' : 'en-GB', { hour: '2-digit', minute: '2-digit', timeZone: booking.timezone }).format(new Date(booking.holdExpiresAt))
    : '';
  // After the gateway: the guest sees what happened before anything else
  const lead = held
    ? (shown === 'failed' || shown === 'expired' ? t('lead_payment_failed', { time: holdUntil }) : t('lead_held', { time: holdUntil }))
    : t(`lead_${booking.status}`);

  return (
    <SiteRoot data={site}>
      <SiteHeader data={site} sections={navSections(site, tw)} homeHref={getI18nPath('/', loaded.locale)} />
      <main
        id="main"
        className={cn(wrap, `
          flex flex-col gap-10 py-12
          md:py-16
        `)}
      >
        <div className="flex max-w-3xl flex-col gap-3">
          <p className="text-sm/5 text-(--site-muted) tabular-nums">{t('confirmation', { code: booking.confirmationNo })}</p>
          <h1 className="
            site-display text-[clamp(2.25rem,5vw,3.5rem)]/[1.05]
            tracking-[-0.01em] text-(--site-ink)
          "
          >
            {t(`status_${booking.status}`)}
          </h1>
          <p className="text-lg/7 text-(--site-ink)" aria-live="polite">{lead}</p>
          {booking.status === 'confirmed' && BigInt(booking.paidMinor) === 0n && (
            <p className="text-lg/7 text-(--site-ink)">
              {t('pay_at_hotel_note')}
            </p>
          )}
          {booking.email && booking.status === 'confirmed' && (
            <p className="text-base/7 text-(--site-muted)">
              {t('email_sent', { email: booking.email })}
            </p>
          )}
        </div>
        <div className="
          grid gap-10
          md:grid-cols-12 md:gap-12
        "
        >
          <div className="md:order-2 md:col-span-5">
            <StaySummary
              title={t('summary_title')}
              stay={{
                language: lang,
                roomName: booking.roomName,
                planName: booking.planName,
                mealPlan: booking.mealPlan,
                arrival: booking.arrival,
                departure: booking.departure,
                nights: booking.nights,
                adults: booking.adults,
                children: booking.children,
                currency: booking.currency,
                lines: [
                  ...(BigInt(booking.paidMinor) > 0n ? [{ label: t('summary_paid'), amountMinor: booking.paidMinor }] : []),
                  ...(booking.feeMinor && booking.status === 'cancelled' ? [{ label: t('summary_fee'), amountMinor: booking.feeMinor }] : []),
                ],
                totalMinor: booking.totalMinor,
                taxInclusive: booking.taxInclusive,
                policy: booking.status === 'cancelled' || booking.status === 'released'
                  ? (BigInt(booking.paidMinor) > BigInt(booking.feeMinor ?? '0') ? t('refund_note') : t('nothing_owed'))
                  : policySentence(t, { policy: booking.policy, freeUntil: booking.cancel?.freeUntil ?? null, fee: money(booking.cancel?.freeUntil ? booking.cancel.feeAfterMinor : booking.cancel?.feeMinor ?? '0'), language: lang, timeZone: booking.timezone }),
              }}
            />
          </div>
          <div className="
            flex flex-col gap-8
            md:order-1 md:col-span-7
          "
          >
            <dl className="border-t border-(--site-line)">
              {[
                [t('detail_guest'), booking.guestName],
                [t('detail_checkin'), t('time_from', { time: booking.checkinTime })],
                [t('detail_checkout'), t('time_by', { time: booking.checkoutTime })],
                ...(booking.requests ? [[t('detail_requests'), booking.requests]] : []),
              ].map(([label, value]) => (
                <div
                  key={label}
                  className="
                    flex items-baseline justify-between gap-6 border-b
                    border-(--site-line) py-3
                  "
                >
                  <dt className="text-sm/5 text-(--site-muted)">{label}</dt>
                  <dd className="text-right text-base/6 text-(--site-ink)">{value}</dd>
                </div>
              ))}
            </dl>
            <BookingActions
              token={`${loaded.slug}/${token}`}
              version={booking.version}
              held={held}
              payment={booking.payment}
              payWith={booking.payWith}
              cancel={booking.cancel ? { fee: BigInt(booking.cancel.feeMinor) > 0n ? money(booking.cancel.feeMinor) : '' } : null}
              due={money(due > 0n ? due.toString() : '0')}
              calls={{ cancel: cancelWebsiteBooking, pay: payWebsiteBooking, check: checkWebsitePayment }}
            />
          </div>
        </div>
      </main>
      <SiteFooter data={site} />
    </SiteRoot>
  );
}
