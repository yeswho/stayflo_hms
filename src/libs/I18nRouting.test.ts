import { describe, expect, it } from 'vitest';
import { getLocalePrefix } from './I18nRouting';

describe('getLocalePrefix', () => {
  it.each([
    ['/ne/dashboard', '/ne'],
    ['/ne', '/ne'],
    ['/en/onboarding/organization-selection', '/en'],
    ['/dashboard', ''],
    ['/', ''],
    ['/news/dashboard', ''], // a segment that only starts like a locale
  ])('%s → "%s"', (pathname, expected) => {
    expect(getLocalePrefix(pathname)).toBe(expected);
  });
});
