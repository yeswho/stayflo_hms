import type { Metadata } from 'next';
import type { SiteParams } from '../site';
import type { SiteSearchOutcome } from '@/features/website/components/SiteAvailability';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { headers } from 'next/headers';
import { siteTakesBookings } from '@/features/booking/queries';
import { SiteAvailability } from '@/features/website/components/SiteAvailability';
import { searchSiteAvailability } from '@/features/website/queries';
import { readSiteSearch } from '@/features/website/search';
import { jsonLdScript, offersJsonLd } from '@/features/website/seo';
import { clientKey, rateLimit } from '@/server/rateLimit';
import { getI18nPath } from '@/utils/Helpers';
import { loadPublicSite, siteMetadata } from '../site';

// A hotel's website, dates and prices (Unit 10.2): the staff availability search restricted to the plans sold
// online, for anyone, so rate-limited per address (Redis, src/server/rateLimit.ts). Searches aren't indexed.

type Props = SiteParams & { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Searches per address per minute: room for a guest trying dates, not for a scraper. */
const SEARCH_LIMIT = { name: 'site-search', max: 20, windowSeconds: 60 };

export async function generateMetadata(props: Props): Promise<Metadata> {
  const loaded = await loadPublicSite(props, '/availability');
  const t = await getTranslations({ locale: loaded.locale, namespace: 'Website' });
  const query = await props.searchParams;
  return siteMetadata(loaded, '/availability', { title: t('search_title'), index: query.arrival === undefined });
}

export default async function SiteAvailabilityPage(props: Props) {
  const loaded = await loadPublicSite(props, '/availability');
  setRequestLocale(loaded.locale);
  const { site, origin } = loaded;
  const minDate = site.quoteScope.businessDate;
  const { values, search, submitted } = readSiteSearch(await props.searchParams, minDate);

  let outcome: SiteSearchOutcome = { kind: 'none' };
  if (submitted && !search) {
    outcome = { kind: 'invalid' };
  } else if (search) {
    const limit = await rateLimit(SEARCH_LIMIT, clientKey(await headers()));
    outcome = limit.ok
      ? { kind: 'result', result: await searchSiteAvailability(site.quoteScope, search) }
      : { kind: 'rate_limited', retryAfter: limit.retryAfter };
  }
  // The Book button only when the search found something and the site can take the booking
  const bookHref = outcome.kind === 'result' && outcome.result.ok && await siteTakesBookings(loaded.slug, site.quoteScope.currency)
    ? getI18nPath('/book', loaded.locale)
    : null;
  const offers = outcome.kind === 'result' ? offersJsonLd(site, origin, outcome.result, values) : null;

  return (
    <>
      {offers && (
        <script
          type="application/ld+json"
          // JSON in a script element: `<` escaped (jsonLdScript) so no hotel text can close it
          // eslint-disable-next-line react/dom-no-dangerously-set-innerhtml
          dangerouslySetInnerHTML={{ __html: jsonLdScript(offers) }}
        />
      )}
      <SiteAvailability
        data={site}
        homeHref={getI18nPath('/', loaded.locale)}
        formAction={getI18nPath('/availability', loaded.locale)}
        values={values}
        minDate={minDate}
        outcome={outcome}
        bookHref={bookHref}
      />
    </>
  );
}
