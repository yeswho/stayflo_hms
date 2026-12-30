'use client';

import type { EventStatus } from '../model';
import type { VenueCalendar as Calendar, CalendarBlock } from '../queries';
import { Presentation } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { EmptyState } from '@/components/EmptyState';
import { Link } from '@/libs/I18nNavigation';
import { addDays } from '@/utils/BusinessDate';
import { cn } from '@/utils/Helpers';

/** Status in ink, not hue, as on the tape chart (DESIGN.md): a hold is outlined, a confirmed event filled. */
const BLOCK: Record<EventStatus, string> = {
  enquiry: 'border-dashed border-foreground/70 bg-card',
  tentative: 'border-foreground/70 bg-card',
  confirmed: 'border-primary bg-primary text-primary-foreground',
  completed: 'border-border bg-card text-muted-foreground',
  cancelled: 'border-border bg-card text-muted-foreground',
  lost: 'border-border bg-card text-muted-foreground',
};
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const th = 'px-3 py-2 text-xs font-medium text-muted-foreground';

/** "Mon 7" in the user's language, for a column head. */
function dayHead(date: string, locale: 'en' | 'ne') {
  return new Intl.DateTimeFormat(locale === 'ne' ? 'ne-NP' : 'en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
}

/**
 * The venue calendar (Unit 14.2, FR-27.1): venues down the side and, for a week, days across with each
 * day's events as blocks; for a day, a time line from midnight to midnight. Every block links to its event.
 */
export function VenueCalendar(props: { propertySlug: string; calendar: Calendar; businessDate: string; canManageVenues: boolean }) {
  const t = useTranslations('Events');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { calendar } = props;
  const label = (b: CalendarBlock) => [
    t('event_no', { no: b.eventNo }),
    b.name,
    t('block_time', { start: b.start, end: b.end }),
    t(`status_${b.status}`),
    b.optionExpired ? t('option_expired') : null,
  ].filter(Boolean).join(', ');
  const href = (b: CalendarBlock) => `/dashboard/${props.propertySlug}/events/${b.eventId}`;

  if (calendar.venues.length === 0) {
    return (
      <EmptyState
        icon={Presentation}
        title={t('no_venues_title')}
        description={t('no_venues_body')}
        action={props.canManageVenues && (
          <Link
            href={`/dashboard/${props.propertySlug}/settings/venues`}
            className="text-sm font-medium underline underline-offset-4"
          >
            {t('no_venues_action')}
          </Link>
        )}
      />
    );
  }

  const legend = (
    <ul
      aria-label={t('legend')}
      className="
        mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs
        text-muted-foreground
      "
    >
      {(['enquiry', 'tentative', 'confirmed', 'completed'] as const).map(status => (
        <li key={status} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn(`inline-block h-3 w-5 rounded-sm border`, BLOCK[status])}
          />
          {t(`status_${status}`)}
        </li>
      ))}
      <li className="text-overdue">{t('option_expired')}</li>
    </ul>
  );

  if (calendar.days === 1) {
    const hours = [0, 3, 6, 9, 12, 15, 18, 21];
    return (
      <div>
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="w-full min-w-3xl text-left text-sm">
            <caption className="sr-only">{t('calendar_day_caption', { date: calendar.start })}</caption>
            <thead className="border-b bg-muted/40">
              <tr>
                <th scope="col" className={cn(th, 'w-40')}>{t('column_venue')}</th>
                <th scope="col" className={cn(th, 'relative h-8 p-0')}>
                  {hours.map(hour => (
                    <span key={hour} className="absolute top-2 num" style={{ left: `${(hour / 24) * 100}%` }}>
                      <span className="pl-1">{`${String(hour).padStart(2, '0')}:00`}</span>
                    </span>
                  ))}
                </th>
              </tr>
            </thead>
            <tbody>
              {calendar.venues.map((venue) => {
                const blocks = calendar.blocks.filter(b => b.venueId === venue.id);
                return (
                  <tr
                    key={venue.id}
                    className="
                      border-b
                      last:border-0
                    "
                  >
                    <th
                      scope="row"
                      className={cn(`px-3 py-2 align-top font-normal`, !venue.isActive && `
                        text-muted-foreground
                      `)}
                    >
                      {venue.name}
                    </th>
                    <td className="relative h-14 p-0">
                      {hours.map(hour => (
                        <span
                          key={hour}
                          aria-hidden="true"
                          className="absolute inset-y-0 border-l"
                          style={{ left: `${(hour / 24) * 100}%` }}
                        />
                      ))}
                      {blocks.length === 0 && <span className="sr-only">{t('venue_free')}</span>}
                      {blocks.map((b) => {
                        const from = minutes(b.start);
                        const to = b.overnight ? 1440 : minutes(b.end);
                        return (
                          <Link
                            key={b.sessionId}
                            href={href(b)}
                            aria-label={label(b)}
                            className={cn(`
                              absolute inset-y-1.5 flex min-w-0 flex-col
                              justify-center overflow-hidden rounded-md border
                              px-2 text-xs
                              focus-visible:outline-2
                              focus-visible:outline-offset-2
                              focus-visible:outline-ring
                            `, BLOCK[b.status], b.overnight && 'rounded-r-none')}
                            style={{ left: `${(from / 1440) * 100}%`, width: `${((to - from) / 1440) * 100}%` }}
                          >
                            <span className="truncate font-medium">{b.name}</span>
                            <span className="truncate num opacity-80">
                              {t('block_time', { start: b.start, end: b.end })}
                              {b.optionExpired && (
                                <span className="ml-1 font-sans text-overdue">
                                  {t('option_expired')}
                                </span>
                              )}
                            </span>
                          </Link>
                        );
                      })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {legend}
      </div>
    );
  }

  const dates = Array.from({ length: calendar.days }, (_, i) => addDays(calendar.start, i));
  return (
    <div>
      <div className="overflow-x-auto rounded-md border bg-card">
        <table className="w-full min-w-4xl table-fixed text-left text-sm">
          <caption className="sr-only">{t('calendar_week_caption', { start: calendar.start, end: dates.at(-1)! })}</caption>
          <thead className="border-b bg-muted/40">
            <tr>
              <th scope="col" className={cn(th, 'w-40')}>{t('column_venue')}</th>
              {dates.map(date => (
                <th
                  key={date}
                  scope="col"
                  className={cn(th, 'num', date === props.businessDate && `
                    font-semibold text-foreground underline underline-offset-4
                  `)}
                  aria-current={date === props.businessDate ? 'date' : undefined}
                >
                  <time dateTime={date}>{dayHead(date, locale)}</time>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {calendar.venues.map(venue => (
              <tr
                key={venue.id}
                className="
                  border-b
                  last:border-0
                "
              >
                <th
                  scope="row"
                  className={cn('px-3 py-2 align-top font-normal', !venue.isActive && `
                    text-muted-foreground
                  `)}
                >
                  {venue.name}
                </th>
                {dates.map((date) => {
                  const blocks = calendar.blocks.filter(b => b.venueId === venue.id && b.date === date);
                  return (
                    <td
                      key={date}
                      className={cn('h-16 border-l p-1 align-top', date === props.businessDate && `
                        bg-accent/50
                      `)}
                    >
                      <ul className="space-y-1">
                        {blocks.map(b => (
                          <li key={b.sessionId}>
                            <Link
                              href={href(b)}
                              aria-label={label(b)}
                              className={cn(`
                                block rounded-md border px-1.5 py-1 text-xs
                                focus-visible:outline-2
                                focus-visible:outline-offset-2
                                focus-visible:outline-ring
                              `, BLOCK[b.status])}
                            >
                              <span className="block num opacity-80">{t('block_time', { start: b.start, end: b.end })}</span>
                              <span className="block truncate font-medium">{b.name}</span>
                              {b.optionExpired && (
                                <span className="block text-overdue">
                                  {t('option_expired')}
                                </span>
                              )}
                            </Link>
                          </li>
                        ))}
                      </ul>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {legend}
    </div>
  );
}
