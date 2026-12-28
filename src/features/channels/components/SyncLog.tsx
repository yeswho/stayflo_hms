'use client';

import type { SyncLogRow } from '../queries';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { formatCount, formatInstant } from '@/utils/nepali-date';

const REASONS = ['unauthorized', 'not_found', 'rate_limited', 'rejected', 'unavailable'] as const;
const reasonKey = (reason: string) => `reason_${(REASONS as readonly string[]).includes(reason) ? reason as (typeof REASONS)[number] : 'unavailable'}` as const;

const control = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

/**
 * A connection's latest pushes (Unit 9.5), newest first: what was sent, what the partner refused and why,
 * and pushes that failed. "Problems only" keeps refusals and failures; the card's refusal count opens it so.
 */
export function SyncLog(props: { providerName: string; rows: SyncLogRow[]; timezone: string; errorsOnly: boolean }) {
  const t = useTranslations('Channels');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const [errorsOnly, setErrorsOnly] = useState(props.errorsOnly);
  const rows = errorsOnly ? props.rows.filter(row => row.error || row.rejected > 0) : props.rows;
  const count = (n: number) => formatCount(n, locale);

  return (
    <div className="flex min-h-full flex-col">
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('log_title', { provider: props.providerName })}</SheetTitle>
        <SheetDescription>{t('log_description')}</SheetDescription>
      </SheetHeader>
      <div className="px-5 py-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className={control} checked={errorsOnly} onChange={event => setErrorsOnly(event.target.checked)} />
          {t('log_errors_only')}
        </label>
      </div>
      {rows.length === 0
        ? (
            <p className="
              mx-5 rounded-md border px-4 py-6 text-sm text-muted-foreground
            "
            >
              {errorsOnly ? t('log_empty_errors') : t('log_empty')}
            </p>
          )
        : (
            <div className="mx-5 mb-5 overflow-x-auto rounded-md border">
              <table className="w-full min-w-136 text-sm">
                <caption className="sr-only">{t('log_caption')}</caption>
                <thead className="
                  border-b bg-muted/40 text-left text-xs text-muted-foreground
                "
                >
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">{t('log_col_started')}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t('log_col_items')}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t('log_col_refused')}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t('log_col_duration')}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t('log_col_outcome')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map(row => (
                    <tr key={row.id} className="align-top">
                      <td className="px-3 py-2 num whitespace-nowrap">{formatInstant(row.startedAt, locale, props.timezone)}</td>
                      <td className="px-3 py-2 text-right num">{count(row.items)}</td>
                      <td className={row.rejected > 0
                        ? `px-3 py-2 text-right num text-destructive`
                        : `px-3 py-2 text-right num`}
                      >
                        {count(row.rejected)}
                      </td>
                      <td className="
                        px-3 py-2 text-right num whitespace-nowrap
                        text-muted-foreground
                      "
                      >
                        {t('log_ms', { ms: count(row.durationMs) })}
                      </td>
                      <td className="px-3 py-2">
                        {row.error
                          ? <span className="text-destructive">{t(reasonKey(row.error))}</span>
                          : row.rejected > 0
                            ? (
                                <ul className="space-y-0.5 text-xs">
                                  {row.rejections.map(r => (
                                    <li key={`${r.code}|${r.date}`}>
                                      <span className="num">{`${r.code} · ${r.date}`}</span>
                                      <span className="text-muted-foreground">{` — ${r.reason}`}</span>
                                    </li>
                                  ))}
                                  {row.rejected > row.rejections.length && (
                                    <li className="text-muted-foreground">{t('log_more', { count: row.rejected - row.rejections.length })}</li>
                                  )}
                                </ul>
                              )
                            : <span className="text-muted-foreground">{t('log_sent')}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
    </div>
  );
}
