import type { Metadata } from 'next';
import type { SiteParams } from '../site';
import type { CheckoutOffer } from '@/features/booking/queries';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { CheckoutForm } from '@/features/booking/components/CheckoutForm';
import { policySentence } from '@/features/booking/components/policy';
import { StaySummary } from '@/features/booking/components/StaySummary';
import { startWebsiteBooking } from '@/features/booking/guest-actions';
import { BookingStayInput } from '@/features/booking/model';
import { getCheckoutOffer } from '@/features/booking/queries';
import { SiteFooter, SiteHeader, SiteRoot } from '@/features/website/components/templates/parts';
import { navSections, wrap } from '@/features/website/components/templates/siteHelpers';
import { cn, getI18nPath } from '@/utils/Helpers';
import { formatMoney } from '@/utils/money';
import { loadPublicSite, siteMetadata } from '../site';

// Checkout on a hotel's website (Unit 10.3, FR-22.3): the room and rate picked on the dates-and-prices page,
// priced again for the stay, then the guest's details and how they pay. Never indexed.

type Props = SiteParams & { searchParams: Promise<Record<string, string | string[] | undefined>> };

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export async function generateMetadata(props: Props): Promise<Metadata> {
  const loaded = await loadPublicSite(props, '/book');
  const t = await getTranslations({ locale: loaded.locale, namespace: 'SiteBooking' });
  return siteMetadata(loaded, '/book', { title: t('checkout_title'), index: false });
}

export default async function SiteBookPage(props: Props) {
  const loaded = await loadPublicSite(props, '/book');
  setRequestLocale(loaded.locale);
  const t = await getTranslations({ locale: loaded.locale, namespace: 'SiteBooking' });
  const tw = await getTranslations({ locale: loaded.locale, namespace: 'Website' });
  const { site } = loaded;
  const query = await props.searchParams;
  const stay = BookingStayInput.safeParse({
    roomTypeId: one(query.room),
    ratePlanId: one(query.plan),
    arrival: one(query.arrival),
    departure: one(query.departure),
    adults: one(query.adults) ?? 2,
    children: one(query.children) ?? 0,
  });
  const offer: CheckoutOffer = stay.success ? (await getCheckoutOffer(loaded.slug, stay.data)) ?? { ok: false, reason: 'unavailable' } : { ok: false, reason: 'unavailable' };
  const searchAgain = stay.success
    ? `${getI18nPath('/availability', loaded.locale)}?${new URLSearchParams({ arrival: stay.data.arrival, departure: stay.data.departure, adults: String(stay.data.adults), children: String(stay.data.children) })}`
    : getI18nPath('/availability', loaded.locale);
  const bookable = offer.ok && offer.payment.length > 0;

  return (
    <SiteRoot data={site}>
      <SiteHeader data={site} sections={navSections(site, tw)} homeHref={getI18nPath('/', loaded.locale)} action={false} />
      <main
        id="main"
        className={cn(wrap, `
          flex flex-col gap-10 py-12
          md:py-16
        `)}
      >
        <div className="flex flex-col gap-3">
          <a
            href={searchAgain}
            className="
              self-start text-sm/5 text-(--site-muted) underline
              underline-offset-4
              hover:text-(--site-ink)
            "
          >
            {t('back_to_rooms')}
          </a>
          <h1 className="
            site-display text-[clamp(2.25rem,5vw,3.5rem)]/[1.05]
            tracking-[-0.01em] text-(--site-ink)
          "
          >
            {t('checkout_title')}
          </h1>
        </div>
        {offer.ok && stay.success
          ? (
              <div className="
                grid gap-10
                md:grid-cols-12 md:gap-12
              "
              >
                <div className="md:order-2 md:col-span-5">
                  <StaySummary
                    title={t('summary_title')}
                    stay={{
                      language: site.language,
                      roomName: offer.roomName,
                      planName: offer.planName,
                      mealPlan: offer.mealPlan,
                      ...stay.data,
                      nights: offer.nights.length,
                      currency: offer.currency,
                      lines: [{ label: t('summary_room', { count: offer.nights.length }), amountMinor: offer.subtotalMinor }, ...offer.taxes.map(tax => ({ label: tax.name, amountMinor: tax.amountMinor }))],
                      totalMinor: offer.totalMinor,
                      taxInclusive: offer.taxInclusive,
                      policy: policySentence(t, { policy: offer.policy, freeUntil: offer.freeUntil, fee: formatMoney(BigInt(offer.feeAfterMinor), offer.currency, site.language), language: site.language, timeZone: offer.timezone }),
                    }}
                  />
                </div>
                <div className="md:order-1 md:col-span-7">
                  {bookable
                    ? (
                        <CheckoutForm
                          site={loaded.slug}
                          language={site.language}
                          stay={stay.data}
                          payment={offer.payment}
                          total={formatMoney(BigInt(offer.totalMinor), offer.currency, site.language)}
                          book={startWebsiteBooking}
                        />
                      )
                    : <p className="text-base/7 text-(--site-ink)">{t('not_bookable')}</p>}
                </div>
              </div>
            )
          : (
              <div className="flex max-w-xl flex-col gap-4">
                <p className="text-base/7 text-(--site-ink)">{t(`offer_${offer.ok ? 'unavailable' : offer.reason}`)}</p>
                <a
                  href={searchAgain}
                  className="
                    self-start text-base text-(--site-ink) underline
                    underline-offset-4
                  "
                >
                  {t('search_again')}
                </a>
              </div>
            )}
      </main>
      <SiteFooter data={site} />
    </SiteRoot>
  );
}
