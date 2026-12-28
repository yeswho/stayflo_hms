// Host routing for hotel websites (Unit 10.2, ADR-031). Pure, so the proxy and its tests share it.
//
// With SITE_DOMAIN set (`stayflo.com`, or `localhost:3000` in development):
// - the app answers on SITE_DOMAIN itself, `www.` and `app.` under it, the NEXT_PUBLIC_APP_URL host, and any
//   `localhost` or `127.0.0.1` host (health checks, end-to-end tests);
// - `{slug}.<SITE_DOMAIN>` is a hotel website: its paths are rewritten under `/{locale}/s/{slug}`, so it can't
//   reach any app page;
// - any other host that is a well-formed public hostname may be a hotel's own domain (Unit 10.4): its paths are
//   rewritten under `/{locale}/s/{hostname}`, and the page answers 404 unless a published site has that domain
//   connected (`stayflo_resolve_site_domain`); anything else is answered 404 here.
// The app's hosts don't serve `/s/…` directly, so a site has one address.
// Without SITE_DOMAIN every host is the app, as before 10.2.

/** The request header the proxy sets on a site's rewrite: the path and query the guest asked for. */
export const SITE_PATH_HEADER = 'x-stayflo-site-path';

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
    | { kind: 'domain'; hostname: string; locale: string; rewrite: string }
    | { kind: 'not_found' };

// Hotels' own domains (Unit 10.4). A hostname is ASCII (an international name in its `xn--` form), at most 253
// characters, of at least two labels of 1–63 letters, digits and inner hyphens, with a top-level label that
// isn't all digits (so never an IP address).
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const TOP_LABEL = /^(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
/** Names that never reach the public internet; `test` and `example` only where the fake hosting is on. */
const PRIVATE_TOP_LABELS = new Set(['localhost', 'local', 'internal', 'invalid', 'onion', 'lan', 'home', 'corp']);
const TEST_TOP_LABELS = new Set(['test', 'example']);

function isHostname(value: string): boolean {
  const labels = value.split('.');
  return value.length <= 253 && labels.length >= 2 && labels.every(label => LABEL.test(label)) && TOP_LABEL.test(labels.at(-1)!);
}

/** SITE_DOMAIN without its port: `localhost:3000` → `localhost`. */
const bareDomain = (siteDomain: string) => siteDomain.toLowerCase().replace(/:\d+$/, '');

/**
 * Whether a hotel may connect this hostname as its site's own domain: a public hostname that isn't StayFlo's
 * (SITE_DOMAIN or under it). `.test` and `.example` names only when `allowTest` (the fake hosting, Unit 10.4).
 */
export function isCustomDomain(value: string, siteDomain: string, options: { allowTest?: boolean } = {}): boolean {
  if (!isHostname(value)) {
    return false;
  }
  const top = value.split('.').at(-1)!;
  if (PRIVATE_TOP_LABELS.has(top) || (TEST_TOP_LABELS.has(top) && !options.allowTest)) {
    return false;
  }
  const ours = bareDomain(siteDomain);
  return value !== ours && !value.endsWith(`.${ours}`);
}

/**
 * The hostname in what someone typed or pasted: `https://www.Hotel.com/rooms` → `www.hotel.com`. International
 * names become their `xn--` form, as DNS stores them. Null for anything that isn't one host (a port, user
 * details, spaces); whether it's allowed is `isCustomDomain`'s question.
 */
export function normalizeHostname(input: string): string | null {
  const raw = input.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/[/?#].*$/, '').replace(/\.$/, '');
  if (raw === '' || /[\s@:]/.test(raw)) {
    return null;
  }
  try {
    return new URL(`http://${raw}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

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
    // A hotel's own domain, perhaps (Unit 10.4). In development it may carry the dev server's port
    const hostname = host.replace(/:\d{1,5}$/, '');
    if (!isHostname(hostname) || hostname === bareDomain(domain) || hostname.endsWith(`.${bareDomain(domain)}`)) {
      return { kind: 'not_found' };
    }
    const { locale, rest } = splitLocale(pathname, config);
    return { kind: 'domain', hostname, locale, rewrite: `/${locale}/s/${hostname}${rest}` };
  }
  const slug = host.slice(0, -suffix.length);
  if (!isSiteSlug(slug)) {
    return { kind: 'not_found' };
  }
  const { locale, rest } = splitLocale(pathname, config);
  return { kind: 'site', slug, locale, rewrite: `/${locale}/s/${slug}${rest}` };
}

const isLocal = (siteDomain: string) => /(?:^|\.)localhost(?::\d+)?$/.test(siteDomain);

/** A site's public origin, e.g. `https://fewa.stayflo.com`; http for a localhost domain. */
export function siteOrigin(slug: string, siteDomain: string): string {
  return `${isLocal(siteDomain) ? 'http' : 'https'}://${slug}.${siteDomain}`;
}

/**
 * A hotel's own domain as an origin (Unit 10.4): `https://www.hotel.com`. In development (a localhost
 * SITE_DOMAIN) it is plain http on the dev server's port, so a `.test` name in /etc/hosts works.
 */
export function domainOrigin(hostname: string, siteDomain: string): string {
  const port = siteDomain.match(/:(\d+)$/)?.[1];
  return isLocal(siteDomain) ? `http://${hostname}${port ? `:${port}` : ''}` : `https://${hostname}`;
}

/** Where guests find a site: its own domain once connected, else its subdomain. */
export function publicOrigin(site: { slug: string; domain: string | null }, siteDomain: string): string {
  return site.domain ? domainOrigin(site.domain, siteDomain) : siteOrigin(site.slug, siteDomain);
}
