import type { EventDetail, VenueView } from '../queries';
import type { PrintBranding } from '@/features/tenancy';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import type { TaxIdKind } from '@/utils/markets';
import { useLocale, useTranslations } from 'next-intl';
import { Fragment } from 'react';
import { PrintButton } from '@/components/PrintButton';
import { cn } from '@/utils/Helpers';
import { bpsToPercent, formatMoney, toMinor } from '@/utils/money';
import { adToBs, formatAd, formatBs, isAdInBsRange } from '@/utils/nepali-date';

// An event's paperwork (Units 14.4, FR-27.2, FR-27.4): the event order sheet for the kitchen and banquet team,
// the attendance sheet the organiser has signed each day, and the quotation with every price for the
// organiser. Ink on white, like every printable; the two working sheets carry no prices.

type SheetProps = { hotel: string; calendar: FiscalCalendar; event: EventDetail; venues: VenueView[] };

function useDualDate(calendar: FiscalCalendar) {
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  return (ad: string) => (
    <>
      <time dateTime={ad} className="num">{formatAd(ad, locale)}</time>
      {calendar === 'nepal' && isAdInBsRange(ad) && (
        <span className="ml-2 text-muted-foreground">
          {formatBs(adToBs(ad), { locale })}
        </span>
      )}
    </>
  );
}

const th = 'py-1.5 pr-3 text-left text-xs font-medium text-muted-foreground';
const td = 'py-1.5 pr-3 align-top';

function Header(props: { title: string; event: EventDetail; hotel: string; aside: React.ReactNode; print: string }) {
  const t = useTranslations('Events');
  const { fields } = props.event;
  return (
    <header className="flex items-start justify-between gap-6 border-b pb-4">
      <div>
        <h1 className="text-lg font-semibold">{props.title}</h1>
        <p className="text-base">
          <span className="num font-semibold">{t('event_no', { no: props.event.eventNo })}</span>
          {` ${fields.name}`}
        </p>
        <p className="text-sm text-muted-foreground">{`${t(`type_${fields.type}`)} · ${fields.organiserName} · ${props.hotel}`}</p>
      </div>
      <div className="text-right text-sm">
        {props.aside}
        <PrintButton label={props.print} />
      </div>
    </header>
  );
}

/** Per day: headcounts, sessions with venue and layout, meals with time and plates; then extras and requests. */
export function EventOrderSheet(props: SheetProps) {
  const t = useTranslations('Events');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const date = useDualDate(props.calendar);
  const venueName = (id: string) => props.venues.find(v => v.id === id)?.name ?? '';
  const { fields } = props.event;
  const contact = [fields.contactName, fields.contactPhone, fields.contactEmail].filter(Boolean).join(' · ');

  return (
    <article className="
      mx-auto max-w-4xl space-y-6 rounded-md border paper bg-card p-8 text-sm
      print:max-w-none print:rounded-none print:border-0 print:p-0
    "
    >
      <Header
        title={t('order_sheet_title')}
        event={props.event}
        hotel={props.hotel}
        print={t('print')}
        aside={(
          <>
            <p>{t(`status_${props.event.status}`)}</p>
            <p className="text-xs text-muted-foreground">{t('order_sheet_contact', { contact })}</p>
          </>
        )}
      />
      {fields.days.map(day => (
        <section
          key={day.date}
          aria-label={formatAd(day.date, locale)}
          className="break-inside-avoid space-y-3"
        >
          <div className="
            flex flex-wrap items-baseline justify-between gap-3 border-b pb-1
          "
          >
            <h2 className="text-base font-semibold">{date(day.date)}</h2>
            <p className="num text-muted-foreground">
              {t('order_sheet_heads', { expected: day.expected, guaranteed: day.guaranteed })}
              {day.actual !== null && ` · ${t('order_sheet_actual', { actual: day.actual })}`}
            </p>
          </div>
          {day.sessions.length > 0 && (
            <table className="w-full">
              <caption className="sr-only">{t('order_sheet_sessions')}</caption>
              <thead>
                <tr>
                  <th scope="col" className={th}>{t('order_sheet_time')}</th>
                  <th scope="col" className={th}>{t('field_venue')}</th>
                  <th scope="col" className={th}>{t('field_layout')}</th>
                </tr>
              </thead>
              <tbody>
                {day.sessions.map(s => (
                  <tr key={`${s.venueId}-${s.start}`} className="border-t">
                    <td className={`
                      ${td}
                      num whitespace-nowrap
                    `}
                    >
                      {`${s.start}–${s.end}`}
                    </td>
                    <td className={td}>{venueName(s.venueId)}</td>
                    <td className={td}>{t(`layout_${s.layout}`)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {day.meals.length > 0 && (
            <table className="w-full">
              <caption className="sr-only">{t('meals_of', { date: formatAd(day.date, locale) })}</caption>
              <thead>
                <tr>
                  <th scope="col" className={th}>{t('field_serve_at')}</th>
                  <th scope="col" className={th}>{t('field_meal')}</th>
                  <th
                    scope="col"
                    className={`
                      ${th}
                      text-right
                    `}
                  >
                    {t('field_plates')}
                  </th>
                  <th scope="col" className={th}>{t('field_meal_note')}</th>
                </tr>
              </thead>
              <tbody>
                {day.meals.map(m => (
                  <tr key={m.id} className="border-t">
                    <td className={`
                      ${td}
                      num
                    `}
                    >
                      {m.time}
                    </td>
                    <td className={td}>{m.name}</td>
                    <td className={`
                      ${td}
                      text-right num font-medium
                    `}
                    >
                      {m.served ?? m.plates}
                    </td>
                    <td className={td}>{m.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ))}
      {fields.lines.length > 0 && (
        <section
          aria-labelledby="sheet-lines"
          className="break-inside-avoid space-y-2"
        >
          <h2 id="sheet-lines" className="border-b pb-1 text-base font-semibold">{t('section_charges')}</h2>
          <ul className="space-y-1">
            {fields.lines.map((l, i) => (
              // eslint-disable-next-line react/no-array-index-key -- lines are shown in their saved order
              <li key={i}>
                <span className="text-muted-foreground">{`${t(`line_${l.kind}`)} · `}</span>
                {l.description}
                {l.kind === 'package'
                  ? <span className="ml-2 num text-muted-foreground">{l.dates.map(d => formatAd(d, locale)).join(', ')}</span>
                  : <span className="ml-2 num text-muted-foreground">{`× ${l.quantity}`}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {(fields.specialRequests || fields.notes) && (
        <section
          aria-labelledby="sheet-notes"
          className="break-inside-avoid space-y-2"
        >
          <h2 id="sheet-notes" className="border-b pb-1 text-base font-semibold">{t('order_sheet_requests')}</h2>
          {fields.specialRequests && <p className="whitespace-pre-line">{fields.specialRequests}</p>}
          {fields.notes && (
            <p className="whitespace-pre-line text-muted-foreground">
              {fields.notes}
            </p>
          )}
        </section>
      )}
    </article>
  );
}

/** One page per day: each guest with their organisation and a space to sign. */
export function AttendanceSheet(props: SheetProps) {
  const t = useTranslations('Events');
  const date = useDualDate(props.calendar);
  const venueName = (id: string) => props.venues.find(v => v.id === id)?.name ?? '';

  return (
    <div className="space-y-8">
      {props.event.fields.days.map(day => (
        <article
          key={day.date}
          className="
            mx-auto max-w-4xl break-after-page space-y-5 rounded-md border paper
            bg-card p-8 text-sm
            print:max-w-none print:rounded-none print:border-0 print:p-0
          "
        >
          <Header
            title={t('attendance_title')}
            event={props.event}
            hotel={props.hotel}
            print={t('print')}
            aside={(
              <>
                <p className="font-medium">{date(day.date)}</p>
                <p className="text-xs text-muted-foreground">{[...new Set(day.sessions.map(s => venueName(s.venueId)))].join(', ')}</p>
              </>
            )}
          />
          <table className="w-full">
            <caption className="sr-only">{t('attendance_title')}</caption>
            <thead>
              <tr>
                <th
                  scope="col"
                  className={`
                    ${th}
                    w-10 text-right
                  `}
                >
                  #
                </th>
                <th scope="col" className={th}>{t('attendee_name')}</th>
                <th scope="col" className={th}>{t('attendee_organisation')}</th>
                <th
                  scope="col"
                  className={`
                    ${th}
                    w-1/3
                  `}
                >
                  {t('attendance_signature')}
                </th>
              </tr>
            </thead>
            <tbody>
              {props.event.attendees.map((a, i) => (
                // eslint-disable-next-line react/no-array-index-key -- the list's order is its key
                <tr key={i} className="h-10 break-inside-avoid border-t">
                  <td className={`
                    ${td}
                    text-right num text-muted-foreground
                  `}
                  >
                    {i + 1}
                  </td>
                  <td className={td}>{a.name}</td>
                  <td className={td}>{a.organisation}</td>
                  <td className={`
                    ${td}
                    border-l
                  `}
                  />
                </tr>
              ))}
            </tbody>
          </table>
        </article>
      ))}
    </div>
  );
}

type QuotationProps = {
  event: EventDetail;
  venues: VenueView[];
  calendar: FiscalCalendar;
  currency: string;
  seller: { name: string; address: string | null; taxId: string | null; taxIdKind: TaxIdKind };
  branding: PrintBranding;
  issued: string;
};

/**
 * The quotation the organiser takes away (FR-27.2): the hotel, whom it is for, the event's days and venues,
 * every charge with how many and at what rate, the discounts, service charge, VAT and the total as saved,
 * what is already paid, and the cancellation terms. Printed or saved as a PDF from the browser; it is not a
 * tax invoice, which the event's account issues after closing.
 */
export function EventQuotation(props: QuotationProps) {
  const t = useTranslations('Events');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const date = useDualDate(props.calendar);
  const { event, seller } = props;
  const { fields, billing } = event;
  const money = (value: string) => formatMoney(toMinor(value, props.currency), props.currency, locale);
  const venueNames = [...new Set(fields.days.flatMap(d => d.sessions.map(s => props.venues.find(v => v.id === s.venueId)?.name ?? '')))].filter(Boolean);
  const first = fields.days[0]?.date;
  const last = fields.days.at(-1)?.date;
  const paid = toMinor(event.account.paid, props.currency);
  const due = toMinor(event.account.balance, props.currency);
  const contact = [fields.contactName, fields.contactPhone, fields.contactEmail].filter(Boolean).join(' · ');
  // A session or meal is stored as `<name> · <date>` (what the folio shows); the date has its own column here
  const label = (item: EventDetail['billing']['items'][number]) => (item.date && item.description.endsWith(` · ${item.date}`) ? item.description.slice(0, -` · ${item.date}`.length) : item.description);
  const fee = fields.cancelFee;
  const right = 'text-right';

  return (
    <article className="
      mx-auto max-w-4xl space-y-6 rounded-md border paper bg-card p-8 text-sm
      print:max-w-none print:rounded-none print:border-0 print:p-0
    "
    >
      <header className="flex items-start justify-between gap-6 border-b pb-4">
        <div className="flex items-start gap-4">
          {props.branding.logoDataUri && (
            // eslint-disable-next-line next/no-img-element -- an inlined data URI on a printable: nothing to optimise
            <img
              src={props.branding.logoDataUri}
              alt=""
              className="h-12 w-auto"
            />
          )}
          <div>
            <p className="text-base font-semibold">{seller.name}</p>
            {seller.address && <p className="text-muted-foreground">{seller.address}</p>}
            {seller.taxId && <p className="num text-muted-foreground">{`${t(`quotation_tax_id_${seller.taxIdKind}`)} ${seller.taxId}`}</p>}
          </div>
        </div>
        <div className="text-right">
          <h1 className="text-lg font-semibold">{t('quotation_title')}</h1>
          <p className="num">{t('event_no', { no: event.eventNo })}</p>
          <p className="text-muted-foreground">
            {t('quotation_issued')}
            {' '}
            {date(props.issued)}
          </p>
          {event.status === 'tentative' && event.optionDate && (
            <p className="text-muted-foreground">
              {t('quotation_valid_until')}
              {' '}
              {date(event.optionDate)}
            </p>
          )}
          <PrintButton label={t('quotation_print')} />
        </div>
      </header>

      <section
        aria-label={t('quotation_for')}
        className="
          grid gap-6
          sm:grid-cols-2
        "
      >
        <div>
          <h2 className={th}>{t('quotation_for')}</h2>
          <p className="font-medium">{fields.organiserName}</p>
          {fields.organiserPan && <p className="num text-muted-foreground">{`${t(`quotation_tax_id_${seller.taxIdKind}`)} ${fields.organiserPan}`}</p>}
          {contact && <p className="text-muted-foreground">{contact}</p>}
        </div>
        <div>
          <h2 className={th}>{t('quotation_event')}</h2>
          <p className="font-medium">{fields.name}</p>
          <p className="text-muted-foreground">{t(`type_${fields.type}`)}</p>
          {first && last && (
            <p>
              {date(first)}
              {last !== first && (
                <>
                  {' – '}
                  {date(last)}
                </>
              )}
            </p>
          )}
          {venueNames.length > 0 && <p className="text-muted-foreground">{venueNames.join(', ')}</p>}
        </div>
      </section>

      <table className="w-full">
        <caption className="sr-only">{t('quotation_title')}</caption>
        <thead className="border-b">
          <tr>
            <th scope="col" className={th}>{t('estimate_item')}</th>
            <th scope="col" className={th}>{t('quotation_date')}</th>
            <th scope="col" className={cn(th, right)}>{t('estimate_quantity')}</th>
            <th scope="col" className={cn(th, right)}>{t('quotation_rate')}</th>
            <th scope="col" className={cn(th, right)}>{t('estimate_discount')}</th>
            <th scope="col" className={cn(th, 'pr-0', right)}>{t('estimate_amount', { currency: props.currency })}</th>
          </tr>
        </thead>
        <tbody>
          {billing.items.length === 0 && (
            <tr><td colSpan={6} className={cn(td, 'text-muted-foreground')}>{t('estimate_empty')}</td></tr>
          )}
          {billing.items.map(item => (
            <tr key={item.ref} className="break-inside-avoid border-b">
              <th scope="row" className={cn(td, 'text-left font-normal')}>
                <span className="text-muted-foreground">{`${t(`estimate_kind_${item.kind}`)} · `}</span>
                {label(item)}
              </th>
              <td className={cn(td, 'num whitespace-nowrap')}>{item.date ? formatAd(item.date, locale) : ''}</td>
              <td className={cn(td, right, 'num whitespace-nowrap')}>{t(`quotation_unit_${item.kind}`, { count: item.quantity })}</td>
              <td className={cn(td, right, 'num')}>{money(item.unitPrice)}</td>
              <td className={cn(td, right, 'num text-muted-foreground')}>{toMinor(item.discount, props.currency) > 0n ? money(`-${item.discount}`) : '–'}</td>
              <td className={cn(td, 'pr-0', right, 'num')}>{money(item.net)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="flex justify-end">
        <dl className="
          grid w-full max-w-xs grid-cols-[1fr_auto] gap-y-1
          [&>dd]:pl-6
        "
        >
          <dt className="text-muted-foreground">{t('preview_charges')}</dt>
          <dd className="text-right num">{money(billing.gross)}</dd>
          {toMinor(billing.discount, props.currency) > 0n && (
            <>
              <dt className="text-muted-foreground">{t('preview_discounts')}</dt>
              <dd className="text-right num">{money(`-${billing.discount}`)}</dd>
            </>
          )}
          <dt className="text-muted-foreground">{t('preview_before_tax')}</dt>
          <dd className="text-right num">{money(billing.net)}</dd>
          {billing.taxes.map(tax => (
            <Fragment key={`${tax.name}|${tax.rateBps}`}>
              <dt className="text-muted-foreground">{tax.rateBps === null ? tax.name : t('estimate_tax', { name: tax.name, rate: bpsToPercent(tax.rateBps) })}</dt>
              <dd className="text-right num">{money(tax.amount)}</dd>
            </Fragment>
          ))}
          <dt className="mt-1 border-t pt-2 text-base font-semibold">{t('estimate_total')}</dt>
          <dd className="
            mt-1 border-t pt-2 text-right num text-base font-semibold
          "
          >
            {money(billing.total)}
          </dd>
          {paid > 0n && (
            <>
              <dt className="text-muted-foreground">{t('quotation_paid')}</dt>
              <dd className="text-right num">{money(`-${event.account.paid}`)}</dd>
              <dt className="font-medium">{due < 0n ? t('account_credit') : t('quotation_due')}</dt>
              <dd className="text-right num font-medium">{formatMoney(due < 0n ? -due : due, props.currency, locale)}</dd>
            </>
          )}
        </dl>
      </div>

      <section
        aria-labelledby="quotation-terms"
        className="break-inside-avoid space-y-1 border-t pt-4"
      >
        <h2 id="quotation-terms" className={th}>{t('quotation_terms')}</h2>
        <p>{t('quotation_terms_headcount')}</p>
        {event.cancellation.freeUntil && (
          <p>
            {t('quotation_terms_cancel', {
              date: formatAd(event.cancellation.freeUntil, locale),
              kind: fee.kind,
              fee: fee.kind === 'percent' ? `${fee.value} %` : money(fee.value),
            })}
          </p>
        )}
        <p className="text-muted-foreground">{t('quotation_not_invoice')}</p>
      </section>

      <footer className="break-inside-avoid space-y-6 pt-6">
        <div className="
          ml-auto w-56 border-t pt-1 text-center text-muted-foreground
        "
        >
          {t('quotation_signature', { hotel: seller.name })}
        </div>
        {props.branding.footer && (
          <p className="
            border-t pt-3 text-center text-xs whitespace-pre-line
            text-muted-foreground
          "
          >
            {props.branding.footer}
          </p>
        )}
      </footer>
    </article>
  );
}
