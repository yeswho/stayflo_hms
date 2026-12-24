import type { MetadataRoute } from 'next';
import { routing } from '@/libs/I18nRouting';
import { getBaseUrl, getI18nPath } from '@/utils/Helpers';

// The public pages, one entry per language, each naming its translations (Unit 7.5). Only the home page
// today; Phase 2 hotel websites will add theirs.
const ROUTES = ['/'];

export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = getBaseUrl();
  const url = (route: string, locale: string) => `${baseUrl}${getI18nPath(route, locale)}`;

  return ROUTES.flatMap(route => routing.locales.map(locale => ({
    url: url(route, locale),
    changeFrequency: 'weekly' as const,
    priority: route === '/' ? 1 : 0.5,
    alternates: {
      languages: {
        ...Object.fromEntries(routing.locales.map(l => [l, url(route, l)])),
        'x-default': url(route, routing.defaultLocale),
      },
    },
  })));
}
