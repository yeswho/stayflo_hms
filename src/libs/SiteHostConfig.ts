import { Env } from './Env';
import { routing } from './I18nRouting';
import { routeHost } from './SiteHost';

// The host routing settings (ADR-031) from the environment, for the proxy and the host-aware robots and
// sitemap. Kept apart from SiteHost.ts, which stays pure for its tests.

const appHost = (() => {
  try {
    return Env.NEXT_PUBLIC_APP_URL ? new URL(Env.NEXT_PUBLIC_APP_URL).host : undefined;
  } catch {
    return undefined;
  }
})();

/** Where a request goes by its host and path (see `routeHost`). */
export function routeRequestHost(host: string | null, pathname: string) {
  return routeHost(host, pathname, {
    siteDomain: Env.SITE_DOMAIN,
    appHost,
    locales: routing.locales,
    defaultLocale: routing.defaultLocale,
  });
}
