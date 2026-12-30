import type { BoardStay } from '../queries';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { useLocale, useTranslations } from 'next-intl';
import { PrintButton } from '@/components/PrintButton';
import { adToBs, formatAd, formatBs, isAdInBsRange } from '@/utils/nepali-date';

/**
 * The vehicles in the house on the business date (Unit 14.1, FR-26.1), printed for the security desk: one
 * row per vehicle with its guest, room and departure, by plate. Ink on white, like every printable.
 */
export function VehiclesSheet(props: {
  hotel: string;
  businessDate: string;
  calendar: FiscalCalendar;
  stays: BoardStay[];
}) {
  const t = useTranslations('Vehicles');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const kinds = (kind: string) => t(`kind_${kind}` as 'kind_car');
  const rows = props.stays
    .flatMap(s => s.vehicles.map(v => ({ ...v, stay: s })))
    .sort((a, b) => a.plate.localeCompare(b.plate, undefined, { numeric: true }));
  const date = (ad: string) => (
    <>
      <time dateTime={ad} className="num">{formatAd(ad, locale)}</time>
      {props.calendar === 'nepal' && isAdInBsRange(ad) && (
        <span className="block text-xs text-muted-foreground">{formatBs(adToBs(ad), { locale })}</span>
      )}
    </>
  );

  return (
    <article className="
      mx-auto max-w-4xl space-y-5 rounded-md border paper bg-card p-8
      print:max-w-none print:rounded-none print:border-0 print:p-0
    "
    >
      <header className="flex items-start justify-between gap-6 border-b pb-4">
        <div>
          <h1 className="text-lg font-semibold">{t('print_title')}</h1>
          <p className="text-sm text-muted-foreground">{props.hotel}</p>
        </div>
        <div className="text-right text-sm">
          <p>{date(props.businessDate)}</p>
          <p className="text-xs text-muted-foreground">{t('print_count', { count: rows.length })}</p>
          <PrintButton label={t('print')} />
        </div>
      </header>
      {rows.length === 0
        ? <p className="py-6 text-sm text-muted-foreground">{t('print_empty')}</p>
        : (
            <table className="w-full text-sm">
              <caption className="sr-only">{t('print_title')}</caption>
              <thead className="border-b text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="py-2 pr-3 text-left font-medium">{t('plate')}</th>
                  <th scope="col" className="py-2 pr-3 text-left font-medium">{t('kind')}</th>
                  <th scope="col" className="py-2 pr-3 text-left font-medium">{t('note')}</th>
                  <th scope="col" className="py-2 pr-3 text-left font-medium">{t('col_guest')}</th>
                  <th scope="col" className="py-2 pr-3 text-left font-medium">{t('col_room')}</th>
                  <th scope="col" className="py-2 text-left font-medium">{t('col_departure')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(row => (
                  <tr
                    key={`${row.stay.id}-${row.plate}`}
                    className="break-inside-avoid border-b align-top"
                  >
                    <td className="py-2 pr-3 num font-medium whitespace-nowrap">{row.plate}</td>
                    <td className="py-2 pr-3">{kinds(row.kind)}</td>
                    <td className="py-2 pr-3 text-muted-foreground">{row.note}</td>
                    <td className="py-2 pr-3">{row.stay.guest.name}</td>
                    <td className="py-2 pr-3 num">{row.stay.room?.number ?? '–'}</td>
                    <td className="py-2">{date(row.stay.departure)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
    </article>
  );
}
