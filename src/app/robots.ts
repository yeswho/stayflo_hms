import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { Env } from '@/libs/Env';
import { siteOrigin } from '@/libs/SiteHost';
import { routeRequestHost } from '@/libs/SiteHostConfig';
import { appRobots, siteRobots } from '@/utils/seoRoutes';

// robots.txt by host (Unit 10.2): a hotel website's own, else the app's (Unit 7.5).
export default async function robots(): Promise<MetadataRoute.Robots> {
  const route = routeRequestHost((await headers()).get('host'), '/');
  return route.kind === 'site' && Env.SITE_DOMAIN ? siteRobots(siteOrigin(route.slug, Env.SITE_DOMAIN)) : appRobots();
}
