import type { Formats } from 'next-intl';

/**
 * `{n, number, count}` in the messages: plain in English; in Nepali, Devanagari digits without grouping. Never
 * format Nepali with Intl's own locale data: Node has it, and many browsers (Playwright's Chromium among them)
 * fall back to en-US, so the server's HTML and the hydrated page would differ (see formatAd()). An explicit
 * numbering system without grouping comes out the same in both. NextIntlClientProvider inherits these.
 */
export function i18nFormats(locale: string): Formats {
  return { number: { count: locale === 'ne' ? { numberingSystem: 'deva', useGrouping: false } : {} } };
}
