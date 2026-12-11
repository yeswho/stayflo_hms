'use client';

import type { GuestStay } from '../queries';
import { useLocale, useTranslations } from 'next-intl';
import { StatusBadge } from '@/components/StatusBadge';
import { STAY_TONE } from '@/components/statusTones';
import { Link } from '@/libs/I18nNavigation';
import { formatAd } from '@/utils/nepali-date';

/** A guest's reservations across the group (FR-5.3), shown on the guest profile. */
export function GuestStays(props: { stays: GuestStay[] }) {
  const t = useTranslations('Reservation');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const statuses: Record<string, string> = {
    confirmed: t('status_confirmed'),
    checked_in: t('status_checked_in'),
    checked_out: t('status_checked_out'),
    cancelled: t('status_cancelled'),
    no_show: t('status_no_show'),
  };
  if (props.stays.length === 0) {
    return (
      <p className="
        rounded-md border border-dashed bg-card px-4 py-6 text-sm
        text-muted-foreground
      "
      >
        {t('no_stays')}
      </p>
    );
  }
  const ad = (value: string) => formatAd(value, locale);

  return (
    <div className="overflow-x-auto rounded-md border bg-card">
      <table className="w-full text-sm">
        <caption className="sr-only">{t('stays_caption')}</caption>
        <thead className="border-b bg-muted/40 text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2 text-left font-medium">{t('stay_dates')}</th>
            <th scope="col" className="px-4 py-2 text-left font-medium">{t('stay_property')}</th>
            <th scope="col" className="px-4 py-2 text-left font-medium">{t('room_type')}</th>
            <th scope="col" className="px-4 py-2 text-left font-medium">{t('stay_status')}</th>
          </tr>
        </thead>
        <tbody>
          {props.stays.map(stay => (
            <tr
              key={stay.id}
              className="
                border-b
                last:border-0
              "
            >
              <th scope="row" className="px-4 py-2 text-left font-normal">
                {stay.canOpen
                  ? (
                      <Link
                        href={`/dashboard/${stay.propertySlug}/reservations/${stay.id}`}
                        className="
                          num font-medium underline-offset-4
                          hover:underline
                        "
                      >
                        {stay.confirmationNo}
                      </Link>
                    )
                  : <span className="num font-medium">{stay.confirmationNo}</span>}
                <span className="block num text-xs text-muted-foreground">{`${ad(stay.arrival)} – ${ad(stay.departure)}`}</span>
              </th>
              <td className="px-4 py-2">{stay.propertyName}</td>
              <td className="px-4 py-2 num">{stay.roomTypeCode}</td>
              <td className="px-4 py-2"><StatusBadge tone={STAY_TONE[stay.status as keyof typeof STAY_TONE] ?? 'neutral'}>{statuses[stay.status]}</StatusBadge></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
