import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { getPublicSite } from '@/features/website/queries';
import { Env } from '@/libs/Env';
import { siteOrigin } from '@/libs/SiteHost';
import { routeRequestHost } from '@/libs/SiteHostConfig';
import { appSitemap, siteSitemap } from '@/utils/seoRoutes';

// sitemap.xml by host (Unit 10.2): a published hotel website's pages, else the app's public pages (Unit 7.5).
// An unknown or unpublished site has an empty one.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const route = routeRequestHost((await headers()).get('host'), '/');
  if (route.kind !== 'site' || !Env.SITE_DOMAIN) {
    return route.kind === 'app' ? appSitemap() : [];
  }
  const site = await getPublicSite(route.slug, 'en');
  return site ? siteSitemap(siteOrigin(route.slug, Env.SITE_DOMAIN), site.publishedAt) : [];
}
