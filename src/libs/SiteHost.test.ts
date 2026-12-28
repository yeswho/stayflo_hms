import { describe, expect, it } from 'vitest';
import { domainOrigin, isCustomDomain, isSiteSlug, normalizeHostname, publicOrigin, routeHost, siteOrigin } from './SiteHost';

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
    // Other hosts may be a hotel's own domain (Unit 10.4): the page answers 404 unless one is connected
    ['www.fewahotel.com', '/', { kind: 'domain', hostname: 'www.fewahotel.com', locale: 'en', rewrite: '/en/s/www.fewahotel.com' }],
    ['WWW.FewaHotel.com.np', '/ne/availability', { kind: 'domain', hostname: 'www.fewahotel.com.np', locale: 'ne', rewrite: '/ne/s/www.fewahotel.com.np/availability' }],
    ['fewahotel.com.', '/', { kind: 'domain', hostname: 'fewahotel.com', locale: 'en', rewrite: '/en/s/fewahotel.com' }],
    ['evil.example', '/s/fewa', { kind: 'domain', hostname: 'evil.example', locale: 'en', rewrite: '/en/s/evil.example/s/fewa' }],
    ['stayflo.com.evil.example', '/', { kind: 'domain', hostname: 'stayflo.com.evil.example', locale: 'en', rewrite: '/en/s/stayflo.com.evil.example' }],
    ['fewastayflo.com', '/', { kind: 'domain', hostname: 'fewastayflo.com', locale: 'en', rewrite: '/en/s/fewastayflo.com' }],
    // Never a domain: not a hostname, an IP address, or under SITE_DOMAIN
    ['203.0.113.7', '/', { kind: 'not_found' }],
    ['fewa_hotel.com', '/', { kind: 'not_found' }],
    ['intranet', '/', { kind: 'not_found' }],
    ['a.b.stayflo.com', '/', { kind: 'not_found' }],
    ['admin.stayflo.com', '/', { kind: 'not_found' }],
    ['ab.stayflo.com', '/', { kind: 'not_found' }],
    ['-fewa.stayflo.com', '/', { kind: 'not_found' }],
    ['fewa--x.stayflo.com', '/', { kind: 'not_found' }],
  ] as const)('%s%s → %o', (host, path, expected) => {
    expect(routeHost(host, path, config)).toEqual(expected);
  });

  it('routes development sites on localhost with the port', () => {
    expect(routeHost('fewa.localhost:3000', '/', dev)).toEqual({ kind: 'site', slug: 'fewa', locale: 'en', rewrite: '/en/s/fewa' });
    expect(routeHost('localhost:3000', '/dashboard', dev)).toEqual({ kind: 'app' });
    // Another port is another host
    expect(routeHost('fewa.localhost:3001', '/', dev)).toEqual({ kind: 'not_found' });
    // A hotel's own domain in development: a .test name in /etc/hosts, on the dev server's port
    expect(routeHost('fewa.test:3000', '/availability', dev)).toEqual({ kind: 'domain', hostname: 'fewa.test', locale: 'en', rewrite: '/en/s/fewa.test/availability' });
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

  it('builds an own domain\'s origin, and prefers it once connected (Unit 10.4)', () => {
    expect(domainOrigin('www.fewahotel.com', 'stayflo.com')).toBe('https://www.fewahotel.com');
    expect(domainOrigin('fewa.test', 'localhost:3000')).toBe('http://fewa.test:3000');
    expect(publicOrigin({ slug: 'fewa', domain: 'www.fewahotel.com' }, 'stayflo.com')).toBe('https://www.fewahotel.com');
    expect(publicOrigin({ slug: 'fewa', domain: null }, 'stayflo.com')).toBe('https://fewa.stayflo.com');
  });
});

describe('hotels\' own domains (Unit 10.4)', () => {
  it.each([
    ['www.fewahotel.com', 'www.fewahotel.com'],
    ['  https://WWW.FewaHotel.com/rooms?x=1 ', 'www.fewahotel.com'],
    ['http://fewahotel.com.np/', 'fewahotel.com.np'],
    ['fewahotel.com.', 'fewahotel.com'],
    ['पोखरा.com', 'xn--21b3bt0d2c.com'],
    ['fewa hotel.com', null],
    ['user@fewahotel.com', null],
    ['fewahotel.com:8443', null],
    ['', null],
  ])('reads %j as %j', (input, expected) => {
    expect(normalizeHostname(input)).toBe(expected);
  });

  it('allows public names that aren\'t StayFlo\'s', () => {
    expect(['www.fewahotel.com', 'fewahotel.com', 'book.fewahotel.com.np', 'xn--21b3bt0d2c.com'].every(name => isCustomDomain(name, 'stayflo.com'))).toBe(true);
    expect([
      'stayflo.com',
      'fewa.stayflo.com',
      'a.b.stayflo.com',
      'localhost',
      'fewa.localhost',
      'fewa.local',
      'printer.lan',
      '203.0.113.7',
      'fewahotel',
      '-fewa.com',
      'fewa-.com',
      `${'a'.repeat(64)}.com`,
      `${'a.'.repeat(127)}com`,
    ].some(name => isCustomDomain(name, 'stayflo.com'))).toBe(false);
  });

  it('allows .test and .example names only with the fake hosting', () => {
    expect(isCustomDomain('fewa.test', 'localhost:3000')).toBe(false);
    expect(isCustomDomain('fewa.test', 'localhost:3000', { allowTest: true })).toBe(true);
    expect(isCustomDomain('fewa.localhost', 'localhost:3000', { allowTest: true })).toBe(false);
  });
});
