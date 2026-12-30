import { describe, expect, it, vi } from 'vitest';
import { routing } from '@/libs/I18nRouting';
import { getBaseUrl, getI18nPath } from './Helpers';

const env = vi.hoisted(() => ({ NEXT_PUBLIC_APP_URL: undefined as string | undefined }));
vi.mock('@/libs/Env', () => ({ Env: env }));

describe('Helpers', () => {
  describe('base URL', () => {
    it('drops a trailing slash from the configured URL, so paths join with one', () => {
      env.NEXT_PUBLIC_APP_URL = 'https://app.stayflo.com/';

      expect(getBaseUrl()).toBe('https://app.stayflo.com');

      env.NEXT_PUBLIC_APP_URL = 'https://app.stayflo.com';

      expect(getBaseUrl()).toBe('https://app.stayflo.com');
    });

    it('falls back to the local server when none is configured', () => {
      env.NEXT_PUBLIC_APP_URL = undefined;

      expect(getBaseUrl()).toBe('http://localhost:3000');
    });
  });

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
