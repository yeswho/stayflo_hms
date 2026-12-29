'use client';

import type { PortalBooking, PortalOverview } from '../queries';
import type { ActionResult } from '@/server/action';
import type { PartnerCall } from '@/server/partner-action';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { cn } from '@/utils/Helpers';
import { formatMoney } from '@/utils/money';
import { formatAd } from '@/utils/nepali-date';

type PartnerAction = (call: PartnerCall) => Promise<ActionResult<unknown>>;

const th = 'px-4 py-2 font-medium';
const STATUS_TONE = { confirmed: 'info', checked_in: 'ok', checked_out: 'neutral', cancelled: 'neutral', no_show: 'warn' } as const;

/**
 * The account's bookings in the portal (Unit 12.2): upcoming first, then those of the last 90 days. A
 * confirmed one can be cancelled after a second press, under its rate's cancellation policy.
 */
export function PortalBookings(props: {
  memberId: string;
  bookings: PortalBooking[];
  businessDate: string;
  currency: string;
  cancel: PartnerAction;
  onCancelled: (code: string) => void;
}) {
  const t = useTranslations('Portal');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const money = (minor: string) => formatMoney(BigInt(minor), props.currency, locale);

  const cancel = (booking: PortalBooking) => {
    setError(null);
    startTransition(async () => {
      const result = await props.cancel({ memberId: props.memberId, input: { reservationId: booking.id, version: booking.version } });
      setConfirming(null);
      if (result.ok) {
        props.onCancelled(booking.confirmationNo);
      } else {
        setError(result.error.code === 'VERSION_CONFLICT' ? t('error_changed') : result.error.code === 'CONFLICT' ? t('error_not_cancellable') : t('error_generic'));
      }
    });
  };

  return (
    <section aria-labelledby="portal-bookings" className="space-y-3">
      <h2 id="portal-bookings" className="text-base font-semibold">{t('bookings_title')}</h2>
      <p className="max-w-prose text-sm text-muted-foreground">{t('bookings_hint')}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {props.bookings.length === 0
        ? (
            <p className="
              rounded-md border bg-card px-4 py-6 text-sm text-muted-foreground
            "
            >
              {t('no_bookings')}
            </p>
          )
        : (
            <div className="overflow-x-auto rounded-md border bg-card">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('bookings_title')}</caption>
                <thead className="text-left text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th scope="col" className={th}>{t('col_confirmation')}</th>
                    <th
                      scope="col"
                      className={cn(th, `
                        hidden
                        sm:table-cell
                      `)}
                    >
                      {t('col_guest')}
                    </th>
                    <th scope="col" className={th}>{t('stay')}</th>
                    <th
                      scope="col"
                      className={cn(th, `
                        hidden
                        md:table-cell
                      `)}
                    >
                      {t('col_room')}
                    </th>
                    <th
                      scope="col"
                      className={cn(th, `
                        hidden text-right
                        sm:table-cell
                      `)}
                    >
                      {t('total')}
                    </th>
                    <th
                      scope="col"
                      className={cn(th, `
                        hidden
                        sm:table-cell
                      `)}
                    >
                      {t('col_status')}
                    </th>
                    <th scope="col" className={th}><span className="sr-only">{t('col_actions')}</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {props.bookings.map((booking) => {
                    const cancellable = booking.status === 'confirmed';
                    return (
                      <tr
                        key={booking.id}
                        className={cn('align-top', booking.status === 'cancelled' && `
                          text-muted-foreground
                        `)}
                      >
                        <td className="px-4 py-2 whitespace-nowrap">
                          <span className="num">{booking.confirmationNo}</span>
                          {/* On a phone the guest and status sit under the confirmation, so Cancel stays on screen */}
                          <span className="
                            block text-xs
                            sm:hidden
                          "
                          >
                            {booking.guestName}
                          </span>
                          <span className="
                            mt-1 block
                            sm:hidden
                          "
                          >
                            <StatusBadge tone={STATUS_TONE[booking.status]}>{t(`status_${booking.status}`)}</StatusBadge>
                          </span>
                        </td>
                        <td className="
                          hidden px-4 py-2
                          sm:table-cell
                        "
                        >
                          {booking.guestName}
                          {booking.specialRequests && (
                            <span
                              className="
                                block max-w-56 truncate text-xs
                                text-muted-foreground
                              "
                              title={booking.specialRequests}
                            >
                              {booking.specialRequests}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 num whitespace-nowrap">
                          {formatAd(booking.arrival, locale)}
                          <span className="block text-xs text-muted-foreground">{t('until', { date: formatAd(booking.departure, locale) })}</span>
                        </td>
                        <td className="
                          hidden px-4 py-2
                          md:table-cell
                        "
                        >
                          {booking.roomType}
                          <span className="block text-xs text-muted-foreground">{booking.plan}</span>
                        </td>
                        <td className="
                          hidden px-4 py-2 text-right num whitespace-nowrap
                          sm:table-cell
                        "
                        >
                          {money(booking.totalMinor)}
                        </td>
                        <td className="
                          hidden px-4 py-2
                          sm:table-cell
                        "
                        >
                          <StatusBadge tone={STATUS_TONE[booking.status]}>{t(`status_${booking.status}`)}</StatusBadge>
                        </td>
                        <td className="px-2 py-1 text-right whitespace-nowrap">
                          {cancellable && confirming !== booking.id && (
                            <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(booking.id)} aria-label={t('cancel_label', { code: booking.confirmationNo })}>
                              {t('cancel')}
                            </Button>
                          )}
                          {cancellable && confirming === booking.id && (
                            <span className="inline-flex items-center gap-1">
                              <Button type="button" size="sm" variant="destructive" pending={pending} onClick={() => cancel(booking)}>
                                {t('cancel_confirm')}
                              </Button>
                              <Button type="button" size="sm" variant="ghost" disabled={pending} onClick={() => setConfirming(null)}>{t('keep')}</Button>
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
    </section>
  );
}

/**
 * What the account owes the hotel (Unit 12.2): its open city ledger items, each with the agency's
 * commission credited, and the net it pays.
 */
export function PortalStatement(props: { overview: PortalOverview }) {
  const t = useTranslations('Portal');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { overview } = props;
  const money = (minor: string) => formatMoney(BigInt(minor), overview.currency, locale);
  const commission = BigInt(overview.totals.creditMinor) > 0n;

  return (
    <section aria-labelledby="portal-statement" className="space-y-3">
      <h2 id="portal-statement" className="text-base font-semibold">{t('statement_title')}</h2>
      <p className="max-w-prose text-sm text-muted-foreground">{t('statement_hint', { days: overview.account.paymentTermsDays })}</p>
      {overview.items.length === 0
        ? (
            <p className="
              rounded-md border bg-card px-4 py-6 text-sm text-muted-foreground
            "
            >
              {t('no_items')}
            </p>
          )
        : (
            <div className="overflow-x-auto rounded-md border bg-card">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('statement_title')}</caption>
                <thead className="text-left text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th
                      scope="col"
                      className={cn(th, `
                        hidden
                        sm:table-cell
                      `)}
                    >
                      {t('col_billed')}
                    </th>
                    <th scope="col" className={th}>{t('col_reference')}</th>
                    <th
                      scope="col"
                      className={cn(th, `
                        hidden
                        sm:table-cell
                      `)}
                    >
                      {t('col_due')}
                    </th>
                    {/* An agency on a phone sees what to pay, the gross under it */}
                    <th
                      scope="col"
                      className={cn(th, 'text-right', commission && `
                        hidden
                        sm:table-cell
                      `)}
                    >
                      {t('col_open')}
                    </th>
                    {commission && (
                      <th
                        scope="col"
                        className={cn(th, `
                          hidden text-right
                          sm:table-cell
                        `)}
                      >
                        {t('col_commission')}
                      </th>
                    )}
                    {commission && (
                      <th
                        scope="col"
                        className={cn(th, `text-right`)}
                      >
                        {t('col_net')}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {overview.items.map((item) => {
                    const overdue = item.dueDate < overview.businessDate;
                    return (
                      <tr key={item.id} className="align-top">
                        <td className="
                          hidden px-4 py-2 num whitespace-nowrap
                          sm:table-cell
                        "
                        >
                          {formatAd(item.date, locale)}
                        </td>
                        <td className="px-4 py-2">
                          {item.description}
                          {/* On a phone the due date sits under the stay, so what to pay stays on screen */}
                          <span className="
                            block text-xs text-muted-foreground
                            sm:hidden
                          "
                          >
                            {t('due_on', { date: formatAd(item.dueDate, locale) })}
                            {overdue && <span className="ml-2"><StatusBadge tone="danger">{t('overdue')}</StatusBadge></span>}
                          </span>
                        </td>
                        <td className="
                          hidden px-4 py-2 whitespace-nowrap
                          sm:table-cell
                        "
                        >
                          <span className="num">{formatAd(item.dueDate, locale)}</span>
                          {overdue && <span className="mt-1 block"><StatusBadge tone="danger">{t('overdue')}</StatusBadge></span>}
                        </td>
                        <td className={cn(`
                          px-4 py-2 text-right num whitespace-nowrap
                        `, commission && `
                          hidden
                          sm:table-cell
                        `)}
                        >
                          {money(item.openMinor)}
                        </td>
                        {commission && (
                          <td className="
                            hidden px-4 py-2 text-right num whitespace-nowrap
                            text-muted-foreground
                            sm:table-cell
                          "
                          >
                            {BigInt(item.creditMinor) > 0n ? `−${money(item.creditMinor)}` : '—'}
                          </td>
                        )}
                        {commission && (
                          <td className="
                            px-4 py-2 text-right num font-medium
                            whitespace-nowrap
                          "
                          >
                            {money(item.netMinor)}
                            <span className="
                              block text-xs font-normal text-muted-foreground
                              sm:hidden
                            "
                            >
                              {t('of_owed', { amount: money(item.openMinor) })}
                            </span>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="border-t">
                  <tr>
                    <th
                      scope="row"
                      colSpan={3}
                      className="
                        hidden px-4 py-2 text-left font-medium
                        sm:table-cell
                      "
                    >
                      {commission ? t('totals') : t('net_due')}
                    </th>
                    <th
                      scope="row"
                      className="
                        px-4 py-2 text-left font-medium
                        sm:hidden
                      "
                    >
                      {commission ? t('totals') : t('net_due')}
                    </th>
                    <td className={cn(`
                      px-4 py-2 text-right num font-medium whitespace-nowrap
                    `, commission && `
                      hidden
                      sm:table-cell
                    `)}
                    >
                      {money(overview.totals.openMinor)}
                    </td>
                    {commission && (
                      <td className="
                        hidden px-4 py-2 text-right num whitespace-nowrap
                        text-muted-foreground
                        sm:table-cell
                      "
                      >
                        {`−${money(overview.totals.creditMinor)}`}
                      </td>
                    )}
                    {commission && (
                      <td className="
                        px-4 py-2 text-right num font-semibold whitespace-nowrap
                      "
                      >
                        {money(overview.totals.netMinor)}
                      </td>
                    )}
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
    </section>
  );
}
