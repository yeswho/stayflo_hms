'use client';

import type { EventWarning } from '../model';
import { TriangleAlert } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { formatAd } from '@/utils/nepali-date';

/**
 * What staff should know about a saved event (FR-27.1): another event still on in the same venue and time,
 * and a guaranteed headcount above the layout's seats. Neither blocks the event; a clash between two
 * confirmed events is refused instead, so it never shows here.
 */
export function EventWarnings(props: { warnings: EventWarning[] }) {
  const t = useTranslations('Events');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  if (props.warnings.length === 0) {
    return null;
  }
  return (
    <section
      aria-labelledby="event-warnings"
      className="
        mb-8 rounded-md border border-signal-warn/40 bg-signal-warn/10 px-4 py-3
      "
    >
      <h2
        id="event-warnings"
        className="flex items-center gap-2 text-sm font-medium text-signal-warn"
      >
        <TriangleAlert aria-hidden="true" className="size-4" />
        {t('warnings_title', { count: props.warnings.length })}
      </h2>
      <ul className="mt-2 space-y-1 text-sm">
        {props.warnings.map(w => (
          <li key={w.kind === 'clash' ? `c-${w.eventNo}-${w.venue}-${w.date}` : `k-${w.venue}-${w.date}-${w.layout}`}>
            {w.kind === 'clash'
              ? t('warning_clash', { venue: w.venue, date: formatAd(w.date, locale), no: w.eventNo, name: w.eventName, status: t(`status_${w.status}`) })
              : t('warning_capacity', { venue: w.venue, date: formatAd(w.date, locale), layout: t(`layout_${w.layout}`), seats: w.seats, guaranteed: w.guaranteed })}
          </li>
        ))}
      </ul>
    </section>
  );
}
