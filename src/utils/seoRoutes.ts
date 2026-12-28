import type { MetadataRoute } from 'next';
import { routing } from '@/libs/I18nRouting';
import { getBaseUrl, getI18nPath } from '@/utils/Helpers';

// robots.txt and sitemap.xml for the app's own hosts (Unit 7.5) and for a hotel website's host (Unit 10.2).
// src/app/robots.ts and sitemap.ts pick one by the request's host.

// Only the public home page is for search engines (Unit 7.5). Staff, admin and onboarding pages need a
// sign-in, and the guest pages (`/r/…` room QR menus, `/payment/…` gateway returns) are reached by a
// private link. Each path is listed with and without the `ne` prefix.
const PRIVATE = ['/dashboard', '/admin', '/onboarding', '/sign-in', '/sign-up', '/r/', '/payment/', '/site-preview'];

export function appRobots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/api/', ...routing.locales.flatMap(locale => PRIVATE.map(path => getI18nPath(path, locale)))],
    },
    sitemap: `${getBaseUrl()}/sitemap.xml`,
  };
}

/** A hotel website: everything but its searches (the page itself, without a query, may be indexed). */
export function siteRobots(origin: string): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: routing.locales.map(locale => `${getI18nPath('/availability', locale)}?`),
    },
    sitemap: `${origin}/sitemap.xml`,
  };
}

/** Each route once per language, naming its translations. */
function entries(origin: string, routes: string[], extra: Partial<MetadataRoute.Sitemap[number]> = {}): MetadataRoute.Sitemap {
  const url = (route: string, locale: string) => `${origin}${getI18nPath(route, locale)}`;
  return routes.flatMap(route => routing.locales.map(locale => ({
    url: url(route, locale),
    changeFrequency: 'weekly' as const,
    priority: route === '/' ? 1 : 0.5,
    alternates: {
      languages: {
        ...Object.fromEntries(routing.locales.map(l => [l, url(route, l)])),
        'x-default': url(route, routing.defaultLocale),
      },
    },
    ...extra,
  })));
}

/** The app's public pages: only the home page. */
export const appSitemap = (): MetadataRoute.Sitemap => entries(getBaseUrl(), ['/']);

/** A hotel website's pages, last changed when it was published. */
export const siteSitemap = (origin: string, publishedAt: string): MetadataRoute.Sitemap =>
  entries(origin, ['/', '/availability'], { lastModified: publishedAt });
