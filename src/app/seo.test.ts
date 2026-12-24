import { describe, expect, it } from 'vitest';
import robots from './robots';
import sitemap from './sitemap';

describe('robots and sitemap (Unit 7.5)', () => {
  it('lets search engines read the home page only, in both languages', () => {
    const rules = robots().rules as { allow: string; disallow: string[] };

    expect(rules.allow).toBe('/');

    for (const path of ['/dashboard', '/ne/dashboard', '/admin', '/ne/admin', '/r/', '/ne/r/', '/payment/', '/sign-in', '/api/']) {
      expect(rules.disallow).toContain(path);
    }

    // The home page itself is never disallowed
    expect(rules.disallow).not.toContain('/');
    expect(rules.disallow).not.toContain('/ne');
  });

  it('lists the home page in English and Nepali, each naming the other', () => {
    const entries = sitemap();

    expect(entries.map(entry => new URL(entry.url).pathname)).toEqual(['/', '/ne']);

    for (const entry of entries) {
      expect(Object.keys(entry.alternates!.languages!).sort()).toEqual(['en', 'ne', 'x-default']);
    }
  });
});
