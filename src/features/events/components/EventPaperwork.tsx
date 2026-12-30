import type { EventDetail, VenueView } from '../queries';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { useLocale, useTranslations } from 'next-intl';
import { PrintButton } from '@/components/PrintButton';
import { adToBs, formatAd, formatBs, isAdInBsRange } from '@/utils/nepali-date';

// An event's paperwork (Unit 14.4, FR-27.4): the event order sheet for the kitchen and banquet team, and the
// attendance sheet the organiser has signed each day. Ink on white, like every printable; no prices (the
// estimate and the invoice carry those).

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
