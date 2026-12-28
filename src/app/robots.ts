import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { getPublicSite } from '@/features/website/queries';
import { Env } from '@/libs/Env';
import { domainOrigin, publicOrigin, siteOrigin } from '@/libs/SiteHost';
import { routeRequestHost } from '@/libs/SiteHostConfig';
import { appRobots, siteRobots } from '@/utils/seoRoutes';

// robots.txt by host (Unit 10.2): a hotel website's own, else the app's (Unit 7.5). A site's points at the
// sitemap on its canonical address: its own domain once connected (Unit 10.4).
export default async function robots(): Promise<MetadataRoute.Robots> {
  const route = routeRequestHost((await headers()).get('host'), '/');
  if (!Env.SITE_DOMAIN || route.kind === 'app' || route.kind === 'not_found') {
    return appRobots();
  }
  const site = await getPublicSite(route.kind === 'site' ? route.slug : route.hostname, 'en');
  if (site) {
    return siteRobots(publicOrigin(site, Env.SITE_DOMAIN));
  }
  return siteRobots(route.kind === 'site' ? siteOrigin(route.slug, Env.SITE_DOMAIN) : domainOrigin(route.hostname, Env.SITE_DOMAIN));
}
