'use client';

import type { TapeSource, TapeWindow } from '../tape';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { selectClass } from '@/components/form/fieldProps';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { addDays } from '@/utils/BusinessDate';
import { cn } from '@/utils/Helpers';
import { formatAd } from '@/utils/nepali-date';
import { TAPE_SOURCES, TAPE_WINDOWS } from '../tape';

export type TapeView = 'chart' | 'list';

const segment = 'inline-flex h-8 items-center px-2.5 text-sm focus-visible:relative focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/**
 * The tape chart's controls (Unit 2.5): earlier and later windows, back to the business date, the window's
 * length, chart or list, and the key to the bars. Every control is a link, so a window can be bookmarked
 * and the back button works.
 */
export function TapeToolbar(props: { propertySlug: string; start: string; days: TapeWindow; view: TapeView; businessDate: string; source: TapeSource | null }) {
  const t = useTranslations('TapeChart');
  const tSource = useTranslations('Reservation');
  const router = useRouter();
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const href = (next: { start?: string; days?: TapeWindow; view?: TapeView; source?: TapeSource | null }) => {
    const query = new URLSearchParams({ start: next.start ?? props.start, days: String(next.days ?? props.days) });
    if ((next.view ?? props.view) === 'list') {
      query.set('view', 'list');
    }
    const source = next.source === undefined ? props.source : next.source;
    if (source) {
      query.set('source', source);
    }
    return `/dashboard/${props.propertySlug}/tape-chart?${query}`;
  };

  return (
    <div className="mb-3 space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <nav aria-label={t('window_nav')} className="flex items-center gap-1">
          <Link
            href={href({ start: addDays(props.start, -props.days) })}
            className={cn(segment, `
              rounded-md border px-2
              hover:bg-accent
            `)}
            aria-label={t('previous', { count: props.days })}
          >
            <ChevronLeftIcon className="size-4" aria-hidden />
          </Link>
          <Link
            href={href({ start: props.businessDate })}
            className={cn(segment, `
              rounded-md border
              hover:bg-accent
            `, props.start === props.businessDate && `font-medium`)}
            aria-current={props.start === props.businessDate ? 'page' : undefined}
          >
            {t('today')}
          </Link>
          <Link
            href={href({ start: addDays(props.start, props.days) })}
            className={cn(segment, `
              rounded-md border px-2
              hover:bg-accent
            `)}
            aria-label={t('next', { count: props.days })}
          >
            <ChevronRightIcon className="size-4" aria-hidden />
          </Link>
        </nav>
        <p className="num text-sm font-medium">{`${formatAd(props.start, locale)} – ${formatAd(addDays(props.start, props.days - 1), locale)}`}</p>
        <div className="ml-auto flex flex-wrap gap-2">
          <label className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">{tSource('source')}</span>
            <select
              className={cn(selectClass, 'h-8 w-auto')}
              value={props.source ?? ''}
              onChange={event => router.push(href({ source: (event.target.value || null) as TapeSource | null }))}
            >
              <option value="">{t('source_all')}</option>
              {TAPE_SOURCES.map(source => <option key={source} value={source}>{tSource(`source_${source}`)}</option>)}
            </select>
          </label>
          <nav
            aria-label={t('length_nav')}
            className="flex divide-x overflow-hidden rounded-md border"
          >
            {TAPE_WINDOWS.map(days => (
              <Link
                key={days}
                href={href({ days })}
                aria-current={days === props.days ? 'page' : undefined}
                className={cn(segment, days === props.days
                  ? `bg-accent font-medium`
                  : `
                    text-muted-foreground
                    hover:text-foreground
                  `)}
              >
                {t('nights', { count: days })}
              </Link>
            ))}
          </nav>
          <nav
            aria-label={t('view_nav')}
            className="flex divide-x overflow-hidden rounded-md border"
          >
            {(['chart', 'list'] as const).map(view => (
              <Link
                key={view}
                href={href({ view })}
                aria-current={view === props.view ? 'page' : undefined}
                className={cn(segment, view === props.view
                  ? `bg-accent font-medium`
                  : `
                    text-muted-foreground
                    hover:text-foreground
                  `)}
              >
                {view === 'chart' ? t('view_chart') : t('view_list')}
              </Link>
            ))}
          </nav>
        </div>
      </div>
      {props.view === 'chart' && (
        <ul
          aria-label={t('legend')}
          className="
            flex flex-wrap items-center gap-x-4 gap-y-1 text-xs
            text-muted-foreground
          "
        >
          <Key swatch="border-foreground/70 bg-card">{t('status_confirmed')}</Key>
          <Key swatch="border-primary bg-primary">{t('status_checked_in')}</Key>
          <Key swatch="border-border bg-card">{t('legend_ended')}</Key>
          <Key swatch="border-dashed border-foreground/70 bg-card">{t('no_room')}</Key>
          <Key swatch="border-border tape-hatch">{t('out_of_order')}</Key>
          <li className="flex items-center gap-1.5">
            <span
              aria-hidden
              className="
                h-0 w-6 border-b-2 border-dashed border-muted-foreground
              "
            />
            {t('out_of_service')}
          </li>
          <li className="
            basis-full
            sm:ml-auto sm:basis-auto
          "
          >
            {t('keys_hint')}
          </li>
        </ul>
      )}
    </div>
  );
}

function Key(props: { swatch: string; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-1.5">
      <span aria-hidden className={cn('h-3 w-6 rounded-sm border', props.swatch)} />
      {props.children}
    </li>
  );
}
