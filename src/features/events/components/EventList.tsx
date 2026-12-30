'use client';

import type { EventStatus, EventType } from '../model';
import type { EventListRow } from '../queries';
import { CalendarRange } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { EmptyState } from '@/components/EmptyState';
import { selectClass } from '@/components/form/fieldProps';
import { StatusBadge } from '@/components/StatusBadge';
import { EVENT_TONE } from '@/components/statusTones';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatAd } from '@/utils/nepali-date';
import { EVENT_STATUSES, EVENT_TYPES } from '../model';

export type ListFilter = { period: 'upcoming' | 'past'; status: EventStatus | 'option_expired' | null; type: EventType | null };

const th = 'px-3 py-2 text-xs font-medium text-muted-foreground';
const td = 'px-3 py-2 align-top';
const wide = 'max-md:hidden';
const segment = 'inline-flex h-8 items-center px-2.5 text-sm focus-visible:relative focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/** Operations → Events as a list (Unit 14.2): upcoming or past events, by status (or option expired) and type. */
export function EventList(props: { propertySlug: string; events: EventListRow[]; filter: ListFilter }) {
  const t = useTranslations('Events');
  const router = useRouter();
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const href = (next: Partial<ListFilter>) => {
    const filter = { ...props.filter, ...next };
    const query = new URLSearchParams({ view: 'list', period: filter.period });
    if (filter.status) {
      query.set('status', filter.status);
    }
    if (filter.type) {
      query.set('type', filter.type);
    }
    return `/dashboard/${props.propertySlug}/events?${query}`;
  };
  const dates = (row: EventListRow) => (row.firstDay === row.lastDay ? formatAd(row.firstDay, locale) : `${formatAd(row.firstDay, locale)} – ${formatAd(row.lastDay, locale)}`);
  const filtered = props.filter.status !== null || props.filter.type !== null;

  return (
    <section aria-labelledby="events-list-heading" className="space-y-3">
      <h2 id="events-list-heading" className="sr-only">{t('list_title')}</h2>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <nav
          aria-label={t('period_nav')}
          className="flex divide-x overflow-hidden rounded-md border"
        >
          {(['upcoming', 'past'] as const).map(period => (
            <Link
              key={period}
              href={href({ period })}
              aria-current={period === props.filter.period ? 'page' : undefined}
              className={cn(segment, period === props.filter.period
                ? 'bg-accent font-medium'
                : `
                  text-muted-foreground
                  hover:text-foreground
                `)}
            >
              {t(`period_${period}`)}
            </Link>
          ))}
        </nav>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t('filter_status')}</span>
          <select className={cn(selectClass, 'h-8 w-auto')} value={props.filter.status ?? ''} onChange={event => router.push(href({ status: (event.target.value || null) as ListFilter['status'] }))}>
            <option value="">{t('filter_all')}</option>
            {EVENT_STATUSES.map(status => <option key={status} value={status}>{t(`status_${status}`)}</option>)}
            <option value="option_expired">{t('option_expired')}</option>
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{t('filter_type')}</span>
          <select className={cn(selectClass, 'h-8 w-auto')} value={props.filter.type ?? ''} onChange={event => router.push(href({ type: (event.target.value || null) as EventType | null }))}>
            <option value="">{t('filter_all')}</option>
            {EVENT_TYPES.map(type => <option key={type} value={type}>{t(`type_${type}`)}</option>)}
          </select>
        </label>
      </div>

      {props.events.length === 0
        ? (
            <EmptyState
              icon={CalendarRange}
              title={filtered ? t('list_empty_filtered') : t(`list_empty_${props.filter.period}`)}
              description={filtered ? t('list_empty_filtered_body') : t('list_empty_body')}
            />
          )
        : (
            <div className="overflow-x-auto rounded-md border bg-card">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">{t(`period_${props.filter.period}`)}</caption>
                <thead className="border-b bg-muted/40">
                  <tr>
                    <th scope="col" className={cn(th, 'w-16')}>{t('column_no')}</th>
                    <th scope="col" className={th}>{t('column_event')}</th>
                    <th scope="col" className={cn(th, 'whitespace-nowrap')}>{t('column_dates')}</th>
                    <th scope="col" className={cn(th, wide)}>{t('column_venues')}</th>
                    <th scope="col" className={cn(th, wide, 'text-right')}>{t('column_guaranteed')}</th>
                    <th scope="col" className={th}>{t('column_status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {props.events.map(row => (
                    <tr
                      key={row.id}
                      className="
                        border-b
                        last:border-0
                      "
                    >
                      <td className={cn(td, 'num')}>{row.eventNo}</td>
                      <th scope="row" className={cn(td, 'font-normal')}>
                        <Link
                          href={`/dashboard/${props.propertySlug}/events/${row.id}`}
                          className="
                            font-medium underline-offset-4
                            hover:underline
                          "
                        >
                          {row.name}
                        </Link>
                        <span className="block text-xs text-muted-foreground">{`${t(`type_${row.type}`)} · ${row.organiserName}`}</span>
                      </th>
                      <td className={cn(td, 'num whitespace-nowrap')}>{dates(row)}</td>
                      <td className={cn(td, wide)}>{row.venues.join(', ')}</td>
                      <td className={cn(td, wide, 'text-right num')}>{row.guaranteed}</td>
                      <td className={td}>
                        <span className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge tone={EVENT_TONE[row.status]}>{t(`status_${row.status}`)}</StatusBadge>
                          {row.optionExpired && (
                            <span className="text-xs font-medium text-overdue">
                              {t('option_expired')}
                            </span>
                          )}
                          {row.status === 'tentative' && !row.optionExpired && row.optionDate && (
                            <span className="text-xs text-muted-foreground">{t('option_until', { date: formatAd(row.optionDate, locale) })}</span>
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
    </section>
  );
}
