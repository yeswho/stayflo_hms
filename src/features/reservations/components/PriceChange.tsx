'use client';

import type { ModificationPreview } from './types';
import { useLocale, useTranslations } from 'next-intl';
import { formatMoney, toMinor } from '@/utils/money';
import { formatAd } from '@/utils/nepali-date';

/** A modification's nights before and after, with both totals (FR-6.3 review; Unit 2.6 re-quote). */
export function PriceChange(props: { preview: Extract<ModificationPreview, { ok: true }>; currency: string }) {
  const t = useTranslations('ReservationActions');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { preview } = props;
  const money = (decimal: string) => formatMoney(toMinor(decimal, props.currency), props.currency, locale);

  return (
    <table className="w-full text-sm">
      <caption className="sr-only">{t('review_caption')}</caption>
      <thead className="text-xs text-muted-foreground">
        <tr>
          <th scope="col" className="py-1 text-left font-medium">{t('night')}</th>
          <th scope="col" className="py-1 text-right font-medium">{t('before')}</th>
          <th scope="col" className="py-1 text-right font-medium">{t('after')}</th>
        </tr>
      </thead>
      <tbody>
        {preview.nights.map(n => (
          <tr key={n.night} className="border-t">
            <th
              scope="row"
              className="py-1.5 text-left num font-normal"
            >
              {formatAd(n.night, locale)}
            </th>
            <td className="py-1.5 text-right num">
              {n.before === null
                ? (
                    <span className="text-muted-foreground">
                      {t('added')}
                    </span>
                  )
                : money(n.before)}
            </td>
            <td className="py-1.5 text-right num">
              {n.after === null
                ? (
                    <span className="text-muted-foreground">
                      {t('removed')}
                    </span>
                  )
                : money(n.after)}
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="border-t font-medium">
          <th scope="row" className="py-1.5 text-left">{t('total')}</th>
          <td className="py-1.5 text-right num">{money(preview.totalBefore)}</td>
          <td className="py-1.5 text-right num">{money(preview.totalAfter)}</td>
        </tr>
      </tfoot>
    </table>
  );
}
