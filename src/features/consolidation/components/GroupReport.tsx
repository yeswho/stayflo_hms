'use client';

import type { Consolidation } from '../queries';
import { useLocale, useTranslations } from 'next-intl';
import { StatStrip } from '@/components/StatStrip';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Link } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatMoney } from '@/utils/money';
import { formatAd, formatCount, toDevanagariDigits } from '@/utils/nepali-date';

const th = 'px-4 py-2 font-medium';
const td = 'px-4 py-2';
const num = 'px-4 py-2 text-right num whitespace-nowrap';
const foot = 'border-t font-medium';

/** A hairline table with a caption for screen readers; scrolls sideways on a narrow screen. */
function Table(props: { caption: string; children: React.ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-md border bg-card">
      <table className="w-full text-sm">
        <caption className="sr-only">{props.caption}</caption>
        {props.children}
      </table>
    </div>
  );
}

/**
 * The group's consolidated reports (Unit 11.4, FR-23.4): revenue and occupancy for a period, converted at
 * its average rates, and the trial balance on its last day (balances at the closing rate, revenue and
 * expense at each month's average) with the translation difference that balances it. Every converted
 * figure shows the rate it used. Properties without a rate are named, with the way to add one.
 */
export function GroupReport(props: { report: Consolidation; canManageRates: boolean; rangeError?: 'order' | null }) {
  const t = useTranslations('GroupReport');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { report } = props;
  const cur = report.reportingCurrency;
  const money = (minor: string, currency = cur) => formatMoney(BigInt(minor), currency, locale);
  // As the Reports page shows occupancy: two decimals, Devanagari digits in Nepali
  const percent = new Intl.NumberFormat('en', { style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const pct = (bps: number) => (locale === 'ne' ? toDevanagariDigits : (text: string) => text)(percent.format(bps / 10000));
  const translation = BigInt(report.trialBalance.translationMinor);
  const typeWord = (type: string) => t(`type_${type}` as 'type_asset');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <form method="get" className="flex flex-wrap items-end gap-2">
          <div className="space-y-1.5">
            <Label htmlFor="group-from">{t('from')}</Label>
            <Input id="group-from" name="from" type="date" className="w-40 num" defaultValue={report.from} required />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="group-to">{t('to')}</Label>
            <Input id="group-to" name="to" type="date" className="w-40 num" defaultValue={report.to} required />
          </div>
          <Button type="submit" variant="outline">{t('show')}</Button>
        </form>
        {props.canManageRates && (
          <Button asChild variant="outline">
            <Link href="/dashboard/consolidation/rates">{t('manage_rates')}</Link>
          </Button>
        )}
      </div>
      {props.rangeError && <p role="alert" className="text-sm text-destructive">{t('range_order')}</p>}

      {report.missing.length > 0 && (
        <div
          role="status"
          className="
            rounded-md border border-signal-warn/40 bg-signal-warn/10 px-4 py-3
            text-sm
          "
        >
          <p className="font-medium">{t('missing_title', { count: report.missing.length, currency: cur })}</p>
          <p className="mt-0.5">
            {report.missing.map(m => t('missing_item', { name: m.name, currency: m.currency })).join(', ')}
            {' '}
            {props.canManageRates
              ? (
                  <Link
                    href="/dashboard/consolidation/rates"
                    className="
                      underline underline-offset-4
                      focus-visible:outline-2 focus-visible:outline-offset-2
                      focus-visible:outline-ring
                    "
                  >
                    {t('missing_add')}
                  </Link>
                )
              : t('missing_ask')}
          </p>
        </div>
      )}

      <StatStrip
        label={t('summary_label')}
        stats={[
          { label: t('revenue_total'), value: money(report.revenue.totalMinor), hint: t('in_currency', { currency: cur }) },
          { label: t('occupancy'), value: pct(report.occupancy.occupancyBps), hint: t('rooms_sold_of', { sold: formatCount(report.occupancy.roomsSold, locale), available: formatCount(report.occupancy.roomsAvailable, locale) }) },
          { label: t('adr'), value: money(report.occupancy.adrMinor) },
          { label: t('revpar'), value: money(report.occupancy.revparMinor) },
        ]}
      />

      <section aria-labelledby="group-revenue" className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="group-revenue" className="text-base font-semibold">{t('revenue')}</h2>
          <p className="num text-sm text-muted-foreground">{t('range', { from: formatAd(report.from, locale), to: formatAd(report.to, locale) })}</p>
        </div>
        <p className="max-w-prose text-sm text-muted-foreground">{t('revenue_hint')}</p>
        <Table caption={t('revenue')}>
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b">
              <th scope="col" className={th}>{t('col_property')}</th>
              <th
                scope="col"
                className={cn(th, `
                  hidden text-right
                  md:table-cell
                `)}
              >
                {t('col_local_total')}
              </th>
              <th
                scope="col"
                className={cn(th, `
                  hidden text-right
                  sm:table-cell
                `)}
              >
                {t('col_rate')}
              </th>
              <th
                scope="col"
                className={cn(th, `
                  hidden text-right
                  lg:table-cell
                `)}
              >
                {t('col_net')}
              </th>
              <th
                scope="col"
                className={cn(th, `
                  hidden text-right
                  lg:table-cell
                `)}
              >
                {t('col_tax')}
              </th>
              <th scope="col" className={cn(th, 'text-right')}>{t('col_total', { currency: cur })}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {report.revenue.rows.map(r => (
              <tr key={r.propertyId}>
                <td className={td}>{r.name}</td>
                <td className={cn(num, `
                  hidden text-muted-foreground
                  md:table-cell
                `)}
                >
                  {money(r.totalMinor, r.currency)}
                </td>
                <td className={cn(num, `
                  hidden text-muted-foreground
                  sm:table-cell
                `)}
                >
                  {r.currency === cur ? '—' : (locale === 'ne' ? toDevanagariDigits(r.rate) : r.rate)}
                </td>
                <td className={cn(num, `
                  hidden
                  lg:table-cell
                `)}
                >
                  {money(r.groupNetMinor)}
                </td>
                <td className={cn(num, `
                  hidden
                  lg:table-cell
                `)}
                >
                  {money(r.groupTaxMinor)}
                </td>
                <td className={num}>{money(r.groupTotalMinor)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className={foot}>
              <th scope="row" className={cn(td, 'text-left')}>{t('group_total')}</th>
              <td className="
                hidden
                md:table-cell
              "
              />
              <td className="
                hidden
                sm:table-cell
              "
              />
              <td className={cn(num, `
                hidden
                lg:table-cell
              `)}
              >
                {money(report.revenue.netMinor)}
              </td>
              <td className={cn(num, `
                hidden
                lg:table-cell
              `)}
              >
                {money(report.revenue.taxMinor)}
              </td>
              <td className={num}>{money(report.revenue.totalMinor)}</td>
            </tr>
          </tfoot>
        </Table>
      </section>

      <section aria-labelledby="group-occupancy" className="space-y-2">
        <h2 id="group-occupancy" className="text-base font-semibold">{t('occupancy_title')}</h2>
        <p className="max-w-prose text-sm text-muted-foreground">{t('occupancy_hint')}</p>
        <Table caption={t('occupancy_title')}>
          <thead className="text-left text-xs text-muted-foreground">
            <tr className="border-b">
              <th scope="col" className={th}>{t('col_property')}</th>
              <th
                scope="col"
                className={cn(th, `
                  hidden text-right
                  sm:table-cell
                `)}
              >
                {t('col_rooms')}
              </th>
              <th scope="col" className={cn(th, 'text-right')}>{t('occupancy')}</th>
              <th
                scope="col"
                className={cn(th, `
                  hidden text-right
                  md:table-cell
                `)}
              >
                {t('col_local_revenue')}
              </th>
              <th scope="col" className={cn(th, 'text-right')}>{t('col_room_revenue', { currency: cur })}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {report.occupancy.rows.map(r => (
              <tr key={r.propertyId}>
                <td className={td}>{r.name}</td>
                <td className={cn(num, `
                  hidden text-muted-foreground
                  sm:table-cell
                `)}
                >
                  {t('rooms_sold_of', { sold: formatCount(r.roomsSold, locale), available: formatCount(r.roomsAvailable, locale) })}
                </td>
                <td className={num}>{pct(r.occupancyBps)}</td>
                <td className={cn(num, `
                  hidden text-muted-foreground
                  md:table-cell
                `)}
                >
                  {money(r.roomRevenueMinor, r.currency)}
                </td>
                <td className={num}>{money(r.groupRoomRevenueMinor)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className={foot}>
              <th scope="row" className={cn(td, 'text-left')}>{t('group_total')}</th>
              <td className={cn(num, `
                hidden
                sm:table-cell
              `)}
              >
                {t('rooms_sold_of', { sold: formatCount(report.occupancy.roomsSold, locale), available: formatCount(report.occupancy.roomsAvailable, locale) })}
              </td>
              <td className={num}>{pct(report.occupancy.occupancyBps)}</td>
              <td className="
                hidden
                md:table-cell
              "
              />
              <td className={num}>{money(report.occupancy.roomRevenueMinor)}</td>
            </tr>
          </tfoot>
        </Table>
      </section>

      <section aria-labelledby="group-trial-balance" className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="group-trial-balance" className="text-base font-semibold">{t('trial_balance')}</h2>
          <p className="num text-sm text-muted-foreground">{t('as_of', { date: formatAd(report.to, locale) })}</p>
        </div>
        <p className="max-w-prose text-sm text-muted-foreground">{t('trial_balance_hint')}</p>
        {report.trialBalance.rows.length === 0
          ? (
              <p className="
                rounded-md border bg-card px-4 py-6 text-sm
                text-muted-foreground
              "
              >
                {t('no_journal')}
              </p>
            )
          : (
              <Table caption={t('trial_balance')}>
                <thead className="text-left text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th scope="col" className={th}>{t('col_account')}</th>
                    <th
                      scope="col"
                      className={cn(th, `
                        hidden
                        sm:table-cell
                      `)}
                    >
                      {t('col_type')}
                    </th>
                    <th scope="col" className={cn(th, 'text-right')}>{t('col_debit')}</th>
                    <th scope="col" className={cn(th, 'text-right')}>{t('col_credit')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {report.trialBalance.rows.map(r => (
                    <tr key={`${r.code}:${r.name}`}>
                      <td className={td}>
                        <span className="mr-2 num text-muted-foreground">{r.code}</span>
                        {r.name}
                      </td>
                      <td className={cn(td, `
                        hidden text-muted-foreground
                        sm:table-cell
                      `)}
                      >
                        {typeWord(r.type)}
                      </td>
                      <td className={num}>{r.debitMinor === '0' ? '' : money(r.debitMinor)}</td>
                      <td className={num}>{r.creditMinor === '0' ? '' : money(r.creditMinor)}</td>
                    </tr>
                  ))}
                  {translation !== 0n && (
                    <tr>
                      <td className={td}>
                        {t('translation')}
                        <span className="block text-xs text-muted-foreground">{t('translation_hint')}</span>
                      </td>
                      <td className={cn(td, `
                        hidden text-muted-foreground
                        sm:table-cell
                      `)}
                      >
                        {typeWord('equity')}
                      </td>
                      <td className={num}>{translation > 0n ? money(translation.toString()) : ''}</td>
                      <td className={num}>{translation < 0n ? money((-translation).toString()) : ''}</td>
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr className={foot}>
                    <th scope="row" className={cn(td, 'text-left')}>{t('group_total')}</th>
                    <td className="
                      hidden
                      sm:table-cell
                    "
                    />
                    <td className={num}>{money(report.trialBalance.debitMinor)}</td>
                    <td className={num}>{money(report.trialBalance.creditMinor)}</td>
                  </tr>
                </tfoot>
              </Table>
            )}
      </section>
    </div>
  );
}
