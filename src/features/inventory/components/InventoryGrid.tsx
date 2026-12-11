'use client';

import type { InventoryGridData } from './types';
import { useLocale, useTranslations } from 'next-intl';
import { cn } from '@/utils/Helpers';
import { toDevanagariDigits } from '@/utils/nepali-date';
import { describeNight } from './formHelpers';

const dayOfWeek = (night: string) => new Date(`${night}T00:00:00Z`).getUTCDay();

/** Room types down, nights across; each cell the rooms still sellable (PRD FR-3.2, FR-4.4). */
export function InventoryGrid(props: { grid: InventoryGridData; businessDate: string }) {
  const t = useTranslations('InventoryPage');
  const locale = useLocale();
  const digits = (text: string) => (locale === 'ne' ? toDevanagariDigits(text) : text);
  // Literal keys, so the i18n check sees every one
  const tDates = useTranslations('Dates');
  const weekdays = [tDates('weekday_sun'), tDates('weekday_mon'), tDates('weekday_tue'), tDates('weekday_wed'), tDates('weekday_thu'), tDates('weekday_fri'), tDates('weekday_sat')];

  return (
    <div className="overflow-x-auto rounded-md border bg-card">
      <table className="w-full text-sm">
        <caption className="sr-only">{t('grid_caption')}</caption>
        <thead className="border-b bg-muted/40">
          <tr>
            <th
              scope="col"
              className="
                sticky left-0 z-10 bg-card px-3 py-2 text-left text-xs
                font-medium text-muted-foreground
              "
            >
              {t('column_room_type')}
            </th>
            {props.grid.nights.map((night) => {
              const isToday = night === props.businessDate;
              return (
                <th
                  key={night}
                  scope="col"
                  className={cn(`min-w-12 p-2 text-right text-xs font-medium`, isToday
                    ? `text-foreground`
                    : `text-muted-foreground`)}
                >
                  <time dateTime={night} className="block">{weekdays[dayOfWeek(night)]}</time>
                  <span className={cn('block num text-sm', isToday && `
                    font-semibold underline underline-offset-4
                  `)}
                  >
                    {digits(String(Number(night.slice(8))))}
                  </span>
                  {isToday && <span className="sr-only">{t('today')}</span>}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {props.grid.types.map(type => (
            <tr
              key={type.id}
              className="
                border-b
                last:border-0
              "
            >
              <th
                scope="row"
                className="
                  sticky left-0 z-10 bg-card px-3 py-2 text-left font-normal
                  whitespace-nowrap
                "
              >
                <span className="num font-medium">{type.code}</span>
                <span className="
                  ml-2 text-muted-foreground
                  max-sm:hidden
                "
                >
                  {type.name}
                </span>
              </th>
              {props.grid.nights.map((night) => {
                const counts = type.nights[night];
                if (!counts) {
                  return (
                    <td
                      key={night}
                      className="p-2 text-right text-muted-foreground"
                    >
                      <span aria-hidden>–</span>
                      <span className="sr-only">{t('cell_missing')}</span>
                    </td>
                  );
                }
                const cell = describeNight(counts);
                const detail = t('cell_detail', { left: cell.left, physical: counts.physical, sold: counts.sold, outOfOrder: counts.outOfOrder, allowance: counts.allowance });
                return (
                  <td
                    key={night}
                    title={detail}
                    className={cn(
                      'p-2 text-right num whitespace-nowrap',
                      counts.physical === 0 && 'text-muted-foreground',
                      cell.soldOut && 'font-medium text-destructive',
                    )}
                  >
                    <span aria-hidden>
                      {cell.left}
                      {cell.allowance > 0 && (
                        <span className="ml-0.5 text-xs text-muted-foreground">
                          {`+${cell.allowance}`}
                        </span>
                      )}
                    </span>
                    <span className="sr-only">{cell.soldOut ? `${t('sold_out')}. ${detail}` : detail}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
