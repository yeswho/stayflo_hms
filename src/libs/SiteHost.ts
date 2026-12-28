// Host routing for hotel websites (Unit 10.2, ADR-031). Pure, so the proxy and its tests share it.
//
// With SITE_DOMAIN set (`stayflo.com`, or `localhost:3000` in development):
// - the app answers on SITE_DOMAIN itself, `www.` and `app.` under it, the NEXT_PUBLIC_APP_URL host, and any
//   `localhost` or `127.0.0.1` host (health checks, end-to-end tests);
// - `{slug}.<SITE_DOMAIN>` is a hotel website: its paths are rewritten under `/{locale}/s/{slug}`, so it can't
//   reach any app page;
// - any other host is answered 404 (custom domains arrive in Unit 10.4).
// The app's hosts don't serve `/s/…` directly, so a site has one address.
// Without SITE_DOMAIN every host is the app, as before 10.2.

/** Labels a hotel can't have as its address: our own hosts, and names a visitor could take for StayFlo's. */
const RESERVED_SITE_SLUGS: ReadonlySet<string> = new Set([
  'www',
  'app',
  'api',
  'admin',
  'dashboard',
  'mail',
  'email',
  'smtp',
  'ftp',
  'cdn',
  'static',
  'assets',
  'status',
  'docs',
  'help',
  'support',
  'blog',
  'billing',
  'pay',
  'payment',
  'payments',
  'auth',
  'login',
  'signin',
  'signup',
  'account',
  'accounts',
  'clerk',
  'stayflo',
  'staging',
  'dev',
  'test',
  'demo',
  'preview',
  'localhost',
]);

/** A site address: 3–40 lowercase letters, digits and single hyphens, not starting or ending with one. */
const SITE_SLUG = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

export function isSiteSlug(value: string): boolean {
  return SITE_SLUG.test(value) && !value.includes('--') && !RESERVED_SITE_SLUGS.has(value);
}

export type HostRoute
  = | { kind: 'app' }
    | { kind: 'site'; slug: string; locale: string; rewrite: string }
    | { kind: 'not_found' };

type HostConfig = {
  /** SITE_DOMAIN, lowercase, port included when it has one. */
  siteDomain: string | undefined;
  /** The NEXT_PUBLIC_APP_URL host, if set. */
  appHost: string | undefined;
  locales: readonly string[];
  defaultLocale: string;
};

const LOCAL = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/;

/** The locale and the rest of a site path: `/ne/availability` → `ne`, `/availability`. */
function splitLocale(pathname: string, config: HostConfig) {
  const [, first = '', ...rest] = pathname.split('/');
  if (config.locales.includes(first)) {
    return { locale: first, rest: rest.length > 0 && rest.join('/') !== '' ? `/${rest.join('/')}` : '' };
  }
  return { locale: config.defaultLocale, rest: pathname === '/' ? '' : pathname };
}

/** Where a request goes, by its Host header and path. */
export function routeHost(rawHost: string | null, pathname: string, config: HostConfig): HostRoute {
  const host = (rawHost ?? '').trim().toLowerCase().replace(/\.(?=:|$)/, '');
  const domain = config.siteDomain?.toLowerCase();
  if (!domain) {
    return { kind: 'app' };
  }
  const appHosts = new Set([domain, `www.${domain}`, `app.${domain}`, config.appHost?.toLowerCase()].filter(Boolean));
  if (host === '' || appHosts.has(host) || LOCAL.test(host)) {
    // A site page only through its own host: /s/… and /{locale}/s/… don't exist on the app's
    const { rest } = splitLocale(pathname, config);
    return /^\/s(?:\/|$)/.test(rest) ? { kind: 'not_found' } : { kind: 'app' };
  }
  const suffix = `.${domain}`;
  if (!host.endsWith(suffix)) {
    return { kind: 'not_found' };
  }
  const slug = host.slice(0, -suffix.length);
  if (!isSiteSlug(slug)) {
    return { kind: 'not_found' };
  }
  const { locale, rest } = splitLocale(pathname, config);
  return { kind: 'site', slug, locale, rewrite: `/${locale}/s/${slug}${rest}` };
}

/** A site's public origin, e.g. `https://fewa.stayflo.com`; http for a localhost domain. */
export function siteOrigin(slug: string, siteDomain: string): string {
  const local = /(?:^|\.)localhost(?::\d+)?$/.test(siteDomain);
  return `${local ? 'http' : 'https'}://${slug}.${siteDomain}`;
}
