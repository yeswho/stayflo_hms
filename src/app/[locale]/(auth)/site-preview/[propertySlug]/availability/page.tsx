import type { Metadata } from 'next';
import type { SiteSearchOutcome } from '@/features/website/components/SiteAvailability';
import type { SiteLanguage } from '@/features/website/content';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { SiteAvailability } from '@/features/website/components/SiteAvailability';
import { getSiteContent, searchSiteAvailability } from '@/features/website/queries';
import { readSiteSearch } from '@/features/website/search';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';
import { getI18nPath } from '@/utils/Helpers';

// The preview of the website's dates-and-prices page (Unit 10.2), for an editor: the same search the guests get
// (plans sold online only), in the draft's or the published copy's template. Not rate-limited: signed in.

type Props = {
  params: Promise<{ locale: string; propertySlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const languageOf = (locale: string): SiteLanguage => (locale === 'ne' ? 'ne' : 'en');

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Website' });
  return { title: t('search_title'), robots: { index: false, follow: false } };
}

export default async function SitePreviewAvailabilityPage(props: Props) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'property.settings.manage')) {
    notFound();
  }
  const query = await props.searchParams;
  const which = query.view === 'published' ? 'published' : 'draft';
  const site = await getSiteContent(ctx, which, languageOf(locale));
  if (!site) {
    notFound();
  }
  const { values, search, submitted } = readSiteSearch(query, ctx.businessDate);
  const outcome: SiteSearchOutcome = submitted && !search
    ? { kind: 'invalid' }
    : search ? { kind: 'result', result: await searchSiteAvailability(ctx, search) } : { kind: 'none' };

  const path = `/site-preview/${ctx.propertySlug}`;
  const keep = which === 'published' ? '?view=published' : '';
  return (
    <SiteAvailability
      data={{
        ...site,
        photoBase: `${path}/photo`,
        languageHrefs: { en: `${getI18nPath(`${path}/availability`, 'en')}${keep}`, ne: `${getI18nPath(`${path}/availability`, 'ne')}${keep}` },
        searchHref: `${getI18nPath(`${path}/availability`, locale)}${keep}`,
      }}
      homeHref={`${getI18nPath(path, locale)}${keep}`}
      formAction={getI18nPath(`${path}/availability`, locale)}
      hidden={which === 'published' ? { view: 'published' } : undefined}
      values={values}
      minDate={ctx.businessDate}
      outcome={outcome}
    />
  );
}
