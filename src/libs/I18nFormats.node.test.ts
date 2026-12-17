import { createTranslator } from 'next-intl';
import { describe, expect, it } from 'vitest';
import en from '@/locales/en.json';
import ne from '@/locales/ne.json';
import { formatCount, formatInstant } from '@/utils/nepali-date';
import { i18nFormats } from './I18nFormats';

// The same cases run here in Node (the server, which has Intl's Nepali data) and in I18nFormats.test.tsx in
// Chromium (which, like many browsers, has none). Server and browser must print the same, or hydration fails.

describe('Nepali numbers and times, the same in every runtime', () => {
  it('formats message counts in Devanagari digits without Intl\'s Nepali data', () => {
    const t = createTranslator({ locale: 'ne', messages: ne, formats: i18nFormats('ne'), namespace: 'AdminActions' });

    expect(t('title', { count: 124 })).toBe('१२४ सर्भर कार्य');
    expect(t('title', { count: 12400 })).toBe('१२४०० सर्भर कार्य');
  });

  it('keeps English counts grouped as before', () => {
    const t = createTranslator({ locale: 'en', messages: en, formats: i18nFormats('en'), namespace: 'RoomsPage' });

    expect(t('notice_rooms_added', { count: 1240 })).toBe('1,240 rooms added.');
  });

  it('formats instants and numbers from its own tables', () => {
    expect(formatInstant('2026-12-17T08:30:00Z', 'ne', 'Asia/Kathmandu')).toBe('२०२६ डिसेम्बर १७, १४:१५');
    expect(formatInstant('2026-12-17T08:30:00Z', 'en', 'Asia/Kathmandu')).toBe('17 Dec 2026, 14:15');
    expect(formatInstant('2026-12-17T08:30:00Z', 'ne', 'Asia/Kathmandu', 'time')).toBe('१४:१५');
    expect(formatCount(1240.56, 'ne', 1)).toBe('१,२४०.६');
  });
});
