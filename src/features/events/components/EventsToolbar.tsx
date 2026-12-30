'use client';

import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/libs/I18nNavigation';
import { addDays } from '@/utils/BusinessDate';
import { cn } from '@/utils/Helpers';
import { formatAd } from '@/utils/nepali-date';

export type EventsView = 'calendar' | 'list';
export type CalendarSpan = 1 | 7;

const segment = 'inline-flex h-8 items-center px-2.5 text-sm focus-visible:relative focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';
const current = 'bg-accent font-medium';
const other = `
  text-muted-foreground
  hover:text-foreground
`;

/** The address of a view of Operations → Events, so every view can be bookmarked. */
function eventsHref(propertySlug: string, next: { view: EventsView; start?: string; days?: CalendarSpan }) {
  const query = new URLSearchParams();
  if (next.view === 'list') {
    query.set('view', 'list');
  } else {
    if (next.start) {
      query.set('start', next.start);
    }
    if (next.days) {
      query.set('days', String(next.days));
    }
  }
  const search = query.toString();
  return `/dashboard/${propertySlug}/events${search ? `?${search}` : ''}`;
}

/**
 * Operations → Events controls (Unit 14.2): calendar or list, and for the calendar the window (earlier,
 * today, later) and its length (a day or a week). Every control is a link.
 */
export function EventsToolbar(props: { propertySlug: string; view: EventsView; start: string; days: CalendarSpan; businessDate: string }) {
  const t = useTranslations('Events');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const at = (next: { start?: string; days?: CalendarSpan }) => eventsHref(props.propertySlug, { view: 'calendar', start: next.start ?? props.start, days: next.days ?? props.days });

  return (
    <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
      <nav
        aria-label={t('view_nav')}
        className="flex divide-x overflow-hidden rounded-md border"
      >
        {(['calendar', 'list'] as const).map(view => (
          <Link
            key={view}
            href={view === 'calendar' ? at({}) : eventsHref(props.propertySlug, { view })}
            aria-current={view === props.view ? 'page' : undefined}
            className={cn(segment, view === props.view ? current : other)}
          >
            {t(`view_${view}`)}
          </Link>
        ))}
      </nav>
      {props.view === 'calendar' && (
        <>
          <nav aria-label={t('window_nav')} className="flex items-center gap-1">
            <Link
              href={at({ start: addDays(props.start, -props.days) })}
              className={cn(segment, `
                rounded-md border px-2
                hover:bg-accent
              `)}
              aria-label={t('previous', { count: props.days })}
            >
              <ChevronLeftIcon className="size-4" aria-hidden />
            </Link>
            <Link
              href={at({ start: props.businessDate })}
              className={cn(segment, `
                rounded-md border
                hover:bg-accent
              `, props.start === props.businessDate && `font-medium`)}
              aria-current={props.start === props.businessDate ? 'page' : undefined}
            >
              {t('today')}
            </Link>
            <Link
              href={at({ start: addDays(props.start, props.days) })}
              className={cn(segment, `
                rounded-md border px-2
                hover:bg-accent
              `)}
              aria-label={t('next', { count: props.days })}
            >
              <ChevronRightIcon className="size-4" aria-hidden />
            </Link>
          </nav>
          <p className="num text-sm font-medium">
            {props.days === 1 ? formatAd(props.start, locale) : `${formatAd(props.start, locale)} – ${formatAd(addDays(props.start, props.days - 1), locale)}`}
          </p>
          <nav
            aria-label={t('length_nav')}
            className="ml-auto flex divide-x overflow-hidden rounded-md border"
          >
            {([1, 7] as const).map(days => (
              <Link key={days} href={at({ days })} aria-current={days === props.days ? 'page' : undefined} className={cn(segment, days === props.days ? current : other)}>
                {days === 1 ? t('span_day') : t('span_week')}
              </Link>
            ))}
          </nav>
        </>
      )}
    </div>
  );
}
