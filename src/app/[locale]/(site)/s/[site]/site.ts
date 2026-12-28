import type { Metadata } from 'next';
import type { SiteLanguage } from '@/features/website/content';
import type { PublicSite } from '@/features/website/queries';
import type { SiteData } from '@/features/website/site';
import { notFound } from 'next/navigation';
import { getPublicSite } from '@/features/website/queries';
import { shareImage, siteDescription, siteTitle } from '@/features/website/seo';
import { Env } from '@/libs/Env';
import { siteOrigin } from '@/libs/SiteHost';
import { getI18nPath } from '@/utils/Helpers';
import 'server-only';

// The public hotel website's pages (Unit 10.2, ADR-031). Reached only through `{slug}.<SITE_DOMAIN>`, which
// src/proxy.ts rewrites to `/{locale}/s/{slug}/…`; the app's own hosts answer 404 here. Paths in the page are
// the guest's: `/`, `/ne`, `/availability`, `/photo/…`.

export type SiteParams = { params: Promise<{ locale: string; site: string }> };

/** A page of the site, as the guest's address bar shows it (without the language). */
export type SitePath = '/' | '/availability' | '/book' | `/booking/${string}`;

export type LoadedSite = { locale: string; origin: string; site: PublicSite & SiteData };

const languageOf = (locale: string): SiteLanguage => (locale === 'ne' ? 'ne' : 'en');

/** The published site for this request, as the templates render it at `path`; 404 when there is none. */
export async function loadPublicSite(props: SiteParams, path: SitePath): Promise<LoadedSite & { slug: string }> {
  const { locale, site: slug } = await props.params;
  const domain = Env.SITE_DOMAIN;
  if (!domain) {
    notFound();
  }
  const data = await getPublicSite(slug, languageOf(locale));
  if (!data) {
    notFound();
  }
  return {
    locale,
    slug,
    origin: siteOrigin(slug, domain),
    site: {
      ...data,
      photoBase: '/photo',
      languageHrefs: { en: getI18nPath(path, 'en'), ne: getI18nPath(path, 'ne') },
      searchHref: getI18nPath('/availability', locale),
    },
  };
}

/** Title, description, canonical and language alternates, OpenGraph and Twitter cards for a page of the site. */
export function siteMetadata(loaded: LoadedSite, path: SitePath, page?: { title: string; index: boolean }): Metadata {
  const { site, origin, locale } = loaded;
  const url = (l: string) => `${origin}${getI18nPath(path, l)}`;
  const title = page ? `${page.title} · ${site.property.name}` : siteTitle(site);
  const description = siteDescription(site);
  const share = shareImage(site);
  return {
    title: { absolute: title },
    description,
    alternates: { canonical: url(locale), languages: { 'en': url('en'), 'ne': url('ne'), 'x-default': url('en') } },
    robots: page && !page.index ? { index: false, follow: true } : { index: true, follow: true },
    openGraph: {
      type: 'website',
      siteName: site.property.name,
      title,
      description,
      url: url(locale),
      locale: locale === 'ne' ? 'ne_NP' : 'en_US',
      images: share ? [{ url: `${origin}${share.path}`, width: share.width, height: share.height, alt: share.alt }] : undefined,
    },
    twitter: { card: share ? 'summary_large_image' : 'summary', title, description, images: share ? [`${origin}${share.path}`] : undefined },
  };
}
