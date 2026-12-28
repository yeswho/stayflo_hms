import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { getPublicSite } from '@/features/website/queries';
import { Env } from '@/libs/Env';
import { publicOrigin } from '@/libs/SiteHost';
import { routeRequestHost } from '@/libs/SiteHostConfig';
import { appSitemap, siteSitemap } from '@/utils/seoRoutes';

// sitemap.xml by host (Unit 10.2): a published hotel website's pages, else the app's public pages (Unit 7.5).
// An unknown or unpublished site has an empty one, and so has a subdomain whose site moved to its own domain
// (Unit 10.4): a sitemap lists only its own host's pages.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const route = routeRequestHost((await headers()).get('host'), '/');
  if (route.kind === 'app') {
    return appSitemap();
  }
  if (route.kind === 'not_found' || !Env.SITE_DOMAIN) {
    return [];
  }
  const site = await getPublicSite(route.kind === 'site' ? route.slug : route.hostname, 'en');
  if (!site || (route.kind === 'site' && site.domain)) {
    return [];
  }
  return siteSitemap(publicOrigin(site, Env.SITE_DOMAIN), site.publishedAt);
}
