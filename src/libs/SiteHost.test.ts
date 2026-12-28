import { describe, expect, it } from 'vitest';
import { isSiteSlug, routeHost, siteOrigin } from './SiteHost';

const config = { siteDomain: 'stayflo.com', appHost: 'app.stayflo.com', locales: ['en', 'ne'], defaultLocale: 'en' };
const dev = { ...config, siteDomain: 'localhost:3000', appHost: undefined };

describe('host routing (Unit 10.2, ADR-031)', () => {
  it.each([
    // [host, path, expected]
    ['stayflo.com', '/', { kind: 'app' }],
    ['www.stayflo.com', '/dashboard', { kind: 'app' }],
    ['app.stayflo.com', '/ne/dashboard/pokhara', { kind: 'app' }],
    ['STAYFLO.COM', '/', { kind: 'app' }],
    ['localhost:3008', '/', { kind: 'app' }],
    ['127.0.0.1:5432', '/sign-in', { kind: 'app' }],
    [null, '/', { kind: 'app' }],
    // A site only through its own host
    ['stayflo.com', '/s/fewa', { kind: 'not_found' }],
    ['stayflo.com', '/en/s/fewa/availability', { kind: 'not_found' }],
    ['stayflo.com', '/ne/s', { kind: 'not_found' }],
    ['stayflo.com', '/sign-in', { kind: 'app' }],
    // Sites
    ['fewa.stayflo.com', '/', { kind: 'site', slug: 'fewa', locale: 'en', rewrite: '/en/s/fewa' }],
    ['fewa.stayflo.com', '/ne', { kind: 'site', slug: 'fewa', locale: 'ne', rewrite: '/ne/s/fewa' }],
    ['fewa.stayflo.com', '/ne/', { kind: 'site', slug: 'fewa', locale: 'ne', rewrite: '/ne/s/fewa' }],
    ['fewa.stayflo.com', '/availability', { kind: 'site', slug: 'fewa', locale: 'en', rewrite: '/en/s/fewa/availability' }],
    ['fewa.stayflo.com', '/en/availability', { kind: 'site', slug: 'fewa', locale: 'en', rewrite: '/en/s/fewa/availability' }],
    ['fewa.stayflo.com', '/ne/photo/x/large', { kind: 'site', slug: 'fewa', locale: 'ne', rewrite: '/ne/s/fewa/photo/x/large' }],
    ['Fewa-Lakeside.StayFlo.com', '/', { kind: 'site', slug: 'fewa-lakeside', locale: 'en', rewrite: '/en/s/fewa-lakeside' }],
    ['fewa.stayflo.com.', '/', { kind: 'site', slug: 'fewa', locale: 'en', rewrite: '/en/s/fewa' }],
    // An app page on a site's host is the site's (and 404s there)
    ['fewa.stayflo.com', '/dashboard', { kind: 'site', slug: 'fewa', locale: 'en', rewrite: '/en/s/fewa/dashboard' }],
    // Unknown hosts
    ['evil.example', '/', { kind: 'not_found' }],
    ['stayflo.com.evil.example', '/', { kind: 'not_found' }],
    ['a.b.stayflo.com', '/', { kind: 'not_found' }],
    ['admin.stayflo.com', '/', { kind: 'not_found' }],
    ['ab.stayflo.com', '/', { kind: 'not_found' }],
    ['-fewa.stayflo.com', '/', { kind: 'not_found' }],
    ['fewa--x.stayflo.com', '/', { kind: 'not_found' }],
    ['fewastayflo.com', '/', { kind: 'not_found' }],
  ] as const)('%s%s → %o', (host, path, expected) => {
    expect(routeHost(host, path, config)).toEqual(expected);
  });

  it('routes development sites on localhost with the port', () => {
    expect(routeHost('fewa.localhost:3000', '/', dev)).toEqual({ kind: 'site', slug: 'fewa', locale: 'en', rewrite: '/en/s/fewa' });
    expect(routeHost('localhost:3000', '/dashboard', dev)).toEqual({ kind: 'app' });
    // Another port is another host
    expect(routeHost('fewa.localhost:3001', '/', dev)).toEqual({ kind: 'not_found' });
  });

  it('is off without SITE_DOMAIN: every host is the app', () => {
    const off = { ...config, siteDomain: undefined };

    expect(routeHost('fewa.stayflo.com', '/', off)).toEqual({ kind: 'app' });
    expect(routeHost('evil.example', '/s/fewa', off)).toEqual({ kind: 'app' });
  });

  it('allows only addresses a hotel can have', () => {
    expect(['fewa', 'fewa-lakeside', 'h2o', 'a'.repeat(40)].every(isSiteSlug)).toBe(true);
    expect(['ab', 'a'.repeat(41), 'Fewa', 'fewa_x', 'fewa-', '-fewa', 'fe--wa', 'www', 'admin', 'stayflo', ''].some(isSiteSlug)).toBe(false);
  });

  it('builds the site\'s origin, http only for localhost', () => {
    expect(siteOrigin('fewa', 'stayflo.com')).toBe('https://fewa.stayflo.com');
    expect(siteOrigin('fewa', 'localhost:3000')).toBe('http://fewa.localhost:3000');
  });
});
