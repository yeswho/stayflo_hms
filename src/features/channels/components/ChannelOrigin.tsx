'use client';

import type { ReservationChannel } from '../queries';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatMoney, toMinor } from '@/utils/money';
import { formatAd, formatInstant } from '@/utils/nepali-date';
import { ATTENTION_REASONS } from '../model';

const reasonKey = (reason: string | null) =>
  `reason_${(ATTENTION_REASONS as readonly string[]).includes(reason ?? '') ? reason as (typeof ATTENTION_REASONS)[number] : 'unreadable'}` as const;

/**
 * On a reservation booked through a channel (Unit 9.4): the OTA and its booking code, and every change it
 * sent, newest first, with what became of it. Changes to an OTA booking are made on the OTA.
 */
export function ChannelOrigin(props: { channel: ReservationChannel; propertySlug: string; timezone: string; canQueue: boolean }) {
  const t = useTranslations('ChannelBookings');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { channel } = props;
  const waiting = channel.revisions.some(r => r.status === 'needs_attention');

  return (
    <section
      aria-labelledby="channel-origin-heading"
      className="mt-10 space-y-3"
    >
      <div className="
        flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1
      "
      >
        <h2 id="channel-origin-heading" className="text-base font-semibold">
          {t('origin_title', { ota: channel.otaName ?? t('ota') })}
          {channel.otaCode && (
            <span className="ml-1 num font-normal text-muted-foreground">
              {' '}
              {channel.otaCode}
            </span>
          )}
        </h2>
        {waiting && props.canQueue && (
          <Link
            href={`/dashboard/${props.propertySlug}/channel-bookings`}
            className="
              text-sm font-medium text-destructive underline-offset-4
              hover:underline
              focus-visible:outline-2 focus-visible:outline-offset-2
              focus-visible:outline-ring
            "
          >
            {t('origin_waiting')}
          </Link>
        )}
      </div>
      <p className="text-sm text-muted-foreground">{t('origin_body')}</p>
      <div className="overflow-x-auto rounded-md border bg-card">
        <table className="w-full min-w-136 text-sm">
          <caption className="sr-only">{t('origin_caption')}</caption>
          <thead className="
            border-b bg-muted/40 text-left text-xs text-muted-foreground
          "
          >
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">{t('col_received')}</th>
              <th scope="col" className="px-4 py-2 font-medium">{t('col_change')}</th>
              <th scope="col" className="px-4 py-2 font-medium">{t('col_stay')}</th>
              <th scope="col" className="px-4 py-2 text-right font-medium">{t('col_amount')}</th>
              <th scope="col" className="px-4 py-2 font-medium">{t('col_outcome')}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {channel.revisions.map(r => (
              <tr key={r.id}>
                <td className="
                  px-4 py-2 num whitespace-nowrap text-muted-foreground
                "
                >
                  {formatInstant(r.receivedAt, locale, props.timezone)}
                </td>
                <td className="px-4 py-2">{r.kind ? t(`kind_${r.kind}`) : '—'}</td>
                <td className="px-4 py-2 num whitespace-nowrap">
                  {r.arrival && r.departure ? `${formatAd(r.arrival, locale)} → ${formatAd(r.departure, locale)}` : '—'}
                </td>
                <td className="px-4 py-2 text-right num whitespace-nowrap">{r.amount && r.currency ? formatMoney(toMinor(r.amount, r.currency), r.currency, locale) : '—'}</td>
                <td className={cn('px-4 py-2', (r.status === 'needs_attention' || r.status === 'rejected') && `
                  text-destructive
                `)}
                >
                  {t(`status_${r.status}`)}
                  {r.status === 'needs_attention' && (
                    <span className="block text-xs">
                      {t(reasonKey(r.reason))}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
