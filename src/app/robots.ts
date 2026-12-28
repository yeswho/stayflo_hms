import type { MetadataRoute } from 'next';
import { routing } from '@/libs/I18nRouting';
import { getBaseUrl, getI18nPath } from '@/utils/Helpers';

// Only the public home page is for search engines (Unit 7.5). Staff, admin and onboarding pages need a
// sign-in, and the guest pages (`/r/…` room QR menus, `/payment/…` gateway returns) are reached by a
// private link. Each path is listed with and without the `ne` prefix.
const PRIVATE = ['/dashboard', '/admin', '/onboarding', '/sign-in', '/sign-up', '/r/', '/payment/', '/site-preview'];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/api/', ...routing.locales.flatMap(locale => PRIVATE.map(path => getI18nPath(path, locale)))],
    },
    sitemap: `${getBaseUrl()}/sitemap.xml`,
  };
}
