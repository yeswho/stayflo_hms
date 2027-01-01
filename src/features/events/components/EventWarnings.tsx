'use client';

import type { EventWarning } from '../model';
import { TriangleAlert } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { formatAd } from '@/utils/nepali-date';

/**
 * What staff should know about a saved event (FR-27.1): another event still on in the same venue and time,
 * a guaranteed headcount above the layout's seats, and (Unit 15.6) more of a shared item booked at once than
 * the hotel owns. Neither blocks the event; a clash between two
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
        {props.warnings.map((w) => {
          const date = formatAd(w.date, locale);
          if (w.kind === 'clash') {
            return <li key={`c-${w.eventNo}-${w.venue}-${w.date}`}>{t('warning_clash', { venue: w.venue, date, no: w.eventNo, name: w.eventName, status: t(`status_${w.status}`) })}</li>;
          }
          if (w.kind === 'capacity') {
            return <li key={`k-${w.venue}-${w.date}-${w.layout}`}>{t('warning_capacity', { venue: w.venue, date, layout: t(`layout_${w.layout}`), seats: w.seats, guaranteed: w.guaranteed })}</li>;
          }
          const item = locale === 'ne' && w.itemNe ? w.itemNe : w.item;
          const events = w.events.map(e => t('warning_equipment_event', { no: e.eventNo, name: e.eventName })).join(', ');
          return (
            <li key={`e-${w.item}-${w.date}`}>
              {w.events.length > 0
                ? t('warning_equipment', { item, date, booked: w.booked, owned: w.owned, events })
                : t('warning_equipment_own', { item, date, booked: w.booked, owned: w.owned })}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
