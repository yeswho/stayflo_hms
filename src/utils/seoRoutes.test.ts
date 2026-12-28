import { describe, expect, it } from 'vitest';
import { appRobots, appSitemap, siteRobots, siteSitemap } from './seoRoutes';

describe('robots and sitemap (Units 7.5, 10.2)', () => {
  it('lets search engines read the home page only, in both languages', () => {
    const rules = appRobots().rules as { allow: string; disallow: string[] };

    expect(rules.allow).toBe('/');

    for (const path of ['/dashboard', '/ne/dashboard', '/admin', '/ne/admin', '/r/', '/ne/r/', '/payment/', '/sign-in', '/api/', '/site-preview']) {
      expect(rules.disallow).toContain(path);
    }

    // The home page itself is never disallowed
    expect(rules.disallow).not.toContain('/');
    expect(rules.disallow).not.toContain('/ne');
  });

  it('lists the home page in English and Nepali, each naming the other', () => {
    const entries = appSitemap();

    expect(entries.map(entry => new URL(entry.url).pathname)).toEqual(['/', '/ne']);

    for (const entry of entries) {
      expect(Object.keys(entry.alternates!.languages!).sort()).toEqual(['en', 'ne', 'x-default']);
    }
  });

  it('gives a hotel website its own robots and sitemap, keeping searches out', () => {
    const robots = siteRobots('https://fewa.stayflo.com');

    expect(robots.sitemap).toBe('https://fewa.stayflo.com/sitemap.xml');
    expect((robots.rules as { disallow: string[] }).disallow).toEqual(['/availability?', '/ne/availability?']);

    const entries = siteSitemap('https://fewa.stayflo.com', '2026-12-28T10:00:00.000Z');

    expect(entries.map(entry => entry.url)).toEqual([
      'https://fewa.stayflo.com/',
      'https://fewa.stayflo.com/ne',
      'https://fewa.stayflo.com/availability',
      'https://fewa.stayflo.com/ne/availability',
    ]);
    expect(entries.every(entry => entry.lastModified === '2026-12-28T10:00:00.000Z')).toBe(true);
    expect(entries[1]!.alternates!.languages).toEqual({ 'en': 'https://fewa.stayflo.com/', 'ne': 'https://fewa.stayflo.com/ne', 'x-default': 'https://fewa.stayflo.com/' });
  });
});
