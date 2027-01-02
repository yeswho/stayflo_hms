import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import en from '@/locales/en.json';
import ne from '@/locales/ne.json';

// The page guides (PageGuide.tsx) are read by keys built at run time, so check:i18n can't follow them
// and leaves them out (package.json). These tests stand in: both languages have the same guides, every
// guide a page asks for exists, every guide is used, and the labels they name in bold are real ones.

const shape = (value: unknown): unknown =>
  typeof value === 'object' && value !== null
    ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shape(v)]))
    : typeof value;

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : path.endsWith('.tsx') ? [path] : [];
  });

const strings = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(strings) : [];

/**
 * Every label in a locale file: with its `{…}` placeholders removed, so "Auto-assign arrivals" matches
 * "Auto-assign arrivals {date}", and each plural branch's own text, so "Split cleaning" matches.
 */
const labels = (messages: object) => {
  const { PageGuide: _guides, ...rest } = messages as Record<string, unknown>;
  const tidy = (label: string) => label.replace(/\s+/g, ' ').trim();
  return strings(rest).flatMap(label => [
    tidy(label.replace(/\{[^}]*\}/g, '')),
    ...[...label.matchAll(/\{([^{}]*)\}/g)].map(m => tidy(m[1]!)),
  ]);
};

describe('page guides', () => {
  it('has the same guides, with the same parts, in English and Nepali', () => {
    expect(shape(ne.PageGuide)).toEqual(shape(en.PageGuide));
  });

  it('gives each guide a title, a description and at least one step', () => {
    for (const [page, guide] of Object.entries(en.PageGuide)) {
      expect(guide, page).toMatchObject({ title: expect.any(String), description: expect.any(String) });
      expect(Object.keys((guide as { steps?: object }).steps ?? {}).length, page).toBeGreaterThan(0);
    }
  });

  it('has a guide for every page that asks for one, and no guide no page uses', () => {
    const asked = files('src').flatMap(path => [...readFileSync(path, 'utf8').matchAll(/<PageGuide page="([^"]+)"/g)].map(m => m[1]!));

    expect(new Set(asked)).toEqual(new Set(Object.keys(en.PageGuide)));
  });

  it.each([['en', en], ['ne', ne]] as const)('names in bold only labels the %s screens show', (_locale, messages) => {
    const known = labels(messages);
    const named = strings(messages.PageGuide).flatMap(text => [...text.matchAll(/<b>(.*?)<\/b>/g)].map(m => m[1]!));
    const unknown = named.filter(label => !known.some(k => k === label || k.startsWith(`${label} `) || k.endsWith(` ${label}`)));

    expect(unknown).toEqual([]);
  });
});
