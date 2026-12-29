'use client';

import type { ReservationDetail } from './types';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { useLocale, useTranslations } from 'next-intl';
import { StatusBadge } from '@/components/StatusBadge';
import { STAY_TONE } from '@/components/statusTones';
import { formatPhone } from '@/features/guests';
import { Link } from '@/libs/I18nNavigation';
import { daysBetween } from '@/utils/BusinessDate';
import { formatMoney, toMinor } from '@/utils/money';
import { adToBs, formatAd, formatBs, isAdInBsRange } from '@/utils/nepali-date';

function Row(props: { label: string; children: React.ReactNode }) {
  return (
    <div className="
      grid grid-cols-[9rem_1fr] gap-3 border-b px-4 py-2.5 text-sm
      last:border-0
      max-sm:grid-cols-1 max-sm:gap-0.5
    "
    >
      <dt className="text-muted-foreground">{props.label}</dt>
      <dd>{props.children}</dd>
    </div>
  );
}

function Section(props: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={props.id} className="space-y-2">
      <h2 id={props.id} className="text-sm font-medium">{props.title}</h2>
      {props.children}
    </section>
  );
}

/** A reservation (FR-6.1): stay, guest, booking details, and the nightly price snapshot. The folio is its own panel (FolioPanel). */
export function ReservationView(props: {
  reservation: NonNullable<ReservationDetail>;
  calendar: FiscalCalendar;
  /** The group block's page, for a reservation picked up from one and a viewer with group_block.read (Unit 12.1). */
  groupHref?: string | null;
}) {
  const t = useTranslations('Reservation');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const r = props.reservation;
  const date = (ad: string) => formatAd(ad, locale);
  const bs = (ad: string) => (props.calendar === 'nepal' && isAdInBsRange(ad) ? formatBs(adToBs(ad), { locale }) : null);
  const money = (decimal: string) => formatMoney(toMinor(decimal, r.currency), r.currency, locale);
  const statuses: Record<string, string> = {
    confirmed: t('status_confirmed'),
    checked_in: t('status_checked_in'),
    checked_out: t('status_checked_out'),
    cancelled: t('status_cancelled'),
    no_show: t('status_no_show'),
  };
  const sources: Record<string, string> = {
    walk_in: t('source_walk_in'),
    phone: t('source_phone'),
    email: t('source_email'),
    ota: t('source_ota'),
    direct: t('source_direct'),
    import: t('source_import'),
    portal: t('source_portal'),
  };
  const guarantees: Record<string, string> = { none: t('guarantee_none'), card: t('guarantee_card'), deposit: t('guarantee_deposit'), company: t('guarantee_company') };
  const stayDate = (ad: string) => (
    <>
      <time dateTime={ad} className="num">{date(ad)}</time>
      {bs(ad) && <span className="ml-2 text-xs text-muted-foreground">{bs(ad)}</span>}
    </>
  );
  const guestName = `${r.guest.firstName} ${r.guest.lastName}`.trim();

  return (
    <div className="space-y-8">
      <div className="space-y-1 text-sm">
        <p>
          <StatusBadge tone={STAY_TONE[r.status]}>{statuses[r.status]}</StatusBadge>
          {r.endedOn && <span className="ml-2 num">{date(r.endedOn)}</span>}
          <span className="ml-3 text-muted-foreground">{t('booked_on', { date: date(r.bookedOn) })}</span>
        </p>
        {r.cancelReason && <p className="text-muted-foreground">{t('cancel_reason', { reason: r.cancelReason })}</p>}
        {r.fee !== null && (
          <p>
            {t('fee')}
            {' '}
            <span className="num font-medium">{money(r.fee)}</span>
            <span className="ml-2 text-xs text-muted-foreground">{t('fee_note')}</span>
          </p>
        )}
      </div>

      <div className="
        grid gap-8
        lg:grid-cols-2
      "
      >
        <Section id="r-stay" title={t('section_stay')}>
          <dl className="rounded-md border bg-card">
            <Row label={t('arrival')}>{stayDate(r.arrival)}</Row>
            <Row label={t('departure')}>{stayDate(r.departure)}</Row>
            <Row label={t('room_type')}>
              <span className="num">{r.roomType.code}</span>
              <span className="ml-2">{r.roomType.name}</span>
            </Row>
            <Row label={t('rate_plan')}>
              <span className="num">{r.ratePlan.code}</span>
              <span className="ml-2">{r.ratePlan.name}</span>
              <abbr className="
                ml-2 num text-xs text-muted-foreground no-underline
              "
              >
                {r.ratePlan.mealPlan}
              </abbr>
            </Row>
            {r.group && (
              <Row label={t('group')}>
                {props.groupHref
                  ? (
                      <Link
                        href={props.groupHref}
                        className="
                          font-medium underline-offset-4
                          hover:underline
                        "
                      >
                        {r.group.name}
                      </Link>
                    )
                  : r.group.name}
              </Row>
            )}
            <Row label={t('guests')}>{t('guests_value', { adults: r.adults, children: r.children })}</Row>
            <Row label={t('room')}>
              {r.rooms.length === 0 && <span className="text-muted-foreground">{t('room_unassigned')}</span>}
              {r.rooms.length === 1 && r.rooms[0]!.start === r.arrival && r.rooms[0]!.end === r.departure && (
                <span className="num font-medium">
                  {r.rooms[0]!.number}
                </span>
              )}
              {(r.rooms.length > 1 || (r.rooms.length === 1 && (r.rooms[0]!.start !== r.arrival || r.rooms[0]!.end !== r.departure))) && (
                <ul className="space-y-0.5">
                  {r.rooms.map(x => (
                    <li key={x.start}>
                      <span className="num font-medium">{x.number}</span>
                      <span className="ml-2 num text-xs text-muted-foreground">{`${date(x.start)} – ${date(x.end)}`}</span>
                    </li>
                  ))}
                  {r.rooms.reduce((nights, x) => nights + daysBetween(x.start, x.end), 0) < daysBetween(r.arrival, r.departure) && (
                    <li className="text-xs text-muted-foreground">{t('room_partly')}</li>
                  )}
                </ul>
              )}
            </Row>
          </dl>
        </Section>

        <Section id="r-guest" title={t('section_guest')}>
          <dl className="rounded-md border bg-card">
            <Row label={t('guest_name')}>
              <Link
                href={`/dashboard/guests/${r.guest.id}`}
                className="
                  font-medium underline-offset-4
                  hover:underline
                "
              >
                {guestName}
              </Link>
              {r.guest.vip && <span className="ml-2 text-xs font-medium">{t('vip')}</span>}
            </Row>
            <Row label={t('guest_phone')}>
              {r.guest.phone
                ? <span className="num">{formatPhone(r.guest.phone)}</span>
                : (
                    <span className="text-muted-foreground">
                      –
                    </span>
                  )}
            </Row>
            <Row label={t('guest_email')}>
              {r.guest.email ?? (
                <span className="text-muted-foreground">
                  –
                </span>
              )}
            </Row>
            <Row label={t('source')}>{sources[r.source]}</Row>
            <Row label={t('guarantee')}>{guarantees[r.guarantee]}</Row>
            <Row label={t('special_requests')}>
              {r.specialRequests
                ? <span className="whitespace-pre-line">{r.specialRequests}</span>
                : (
                    <span className="text-muted-foreground">
                      –
                    </span>
                  )}
            </Row>
          </dl>
        </Section>

        <Section id="r-price" title={t('section_price')}>
          <div className="rounded-md border bg-card">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('nights_caption')}</caption>
              <thead className="
                border-b bg-muted/40 text-xs text-muted-foreground
              "
              >
                <tr>
                  <th scope="col" className="px-4 py-2 text-left font-medium">{t('night')}</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">{t('price')}</th>
                </tr>
              </thead>
              <tbody>
                {r.nights.map(n => (
                  <tr key={n.night} className="border-b">
                    <th scope="row" className="px-4 py-2 text-left font-normal">
                      <time dateTime={n.night} className="num">{date(n.night)}</time>
                    </th>
                    <td className="px-4 py-2 text-right num">
                      {money(n.amount)}
                      {n.quoted !== null && (
                        <span className="block text-xs text-muted-foreground">{t('quoted', { amount: money(n.quoted) })}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" className="px-4 py-2 text-left font-medium">{t('total')}</th>
                  <td className="px-4 py-2 text-right num font-medium">{money(r.total)}</td>
                </tr>
              </tfoot>
            </table>
            <p className="border-t px-4 py-2 text-xs text-muted-foreground">
              {r.rateOverrideReason ? t('overridden', { reason: r.rateOverrideReason }) : r.ratePlan.taxInclusive ? t('taxes_included') : t('taxes_at_posting')}
            </p>
          </div>
        </Section>
      </div>
    </div>
  );
}
