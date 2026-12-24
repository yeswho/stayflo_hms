import { describe, expect, it } from 'vitest';
import { routing } from '@/libs/I18nRouting';
import { getI18nPath } from './Helpers';

describe('Helpers', () => {
  describe('I18n path helper', () => {
    it('keeps path unchanged when locale is default', () => {
      const url = '/random-url';
      const locale = routing.defaultLocale;

      expect(getI18nPath(url, locale)).toBe(url);
    });

    it('prefixes path with locale when locale is not default', () => {
      const url = '/random-url';
      const locale = 'ne';

      expect(getI18nPath(url, locale)).toBe(`/ne${url}`);
    });

    it('gives the home page without a trailing slash', () => {
      expect(getI18nPath('/', 'ne')).toBe('/ne');
      expect(getI18nPath('/', routing.defaultLocale)).toBe('/');
    });
  });
});
