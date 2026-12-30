'use client';

import type { Bill } from '../eventBilling';
import type { EventSlot } from '../model';
import type { EventFormOptions } from '../queries';
import type { LineDraft } from './drafts';
import { useLocale, useTranslations } from 'next-intl';
import { cn } from '@/utils/Helpers';
import { bpsToPercent, formatMoney } from '@/utils/money';
import { formatAd } from '@/utils/nepali-date';
import { billedPeople, postingPlan, taxesOf } from '../eventBilling';

type Item = Bill['items'][number];
type Day = { date: string; guaranteed: string; actual: string; sessions: { slot: EventSlot; start: string; end: string }[] };

const GROUPS = ['session', 'meal', 'package', 'extra', 'other'] as const;
const td = 'px-3 py-1.5 align-top';
const people = (value: string) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : 0;
};

/**
 * What the event comes to, line by line, as it is typed (FR-27.2): each charge with how it is worked out
 * (hire per session, plates × price, people × days × price, quantity × price), its discount, then the
 * subtotal, the service charge and VAT from the property's tax rules and the total. The same arithmetic as
 * the saved estimate and closing, so the figure here is the figure on the quotation.
 */
export function EventBreakdown(props: {
  preview: Bill;
  days: Day[];
  lines: LineDraft[];
  options: EventFormOptions;
  currency: string;
  businessDate: string;
}) {
  const t = useTranslations('Events');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const money = (minor: bigint) => formatMoney(minor, props.currency, locale);
  const { preview } = props;
  const plan = postingPlan('preview', preview, { discount: description => description });
  const { taxes, taxMinor } = taxesOf(plan, id => props.options.taxes[id] ?? [], props.currency, props.businessDate);
  const headcount = new Map(props.days.map(d => [d.date, billedPeople({ date: d.date, guaranteed: people(d.guaranteed), actual: d.actual.trim() === '' ? null : people(d.actual) })]));

  /** How an item is worked out, in words: the row's second line. */
  const detail = (item: Item) => {
    const unit = money(item.unitPriceMinor);
    const [d, s] = item.ref.slice(1).split('.').map(Number);
    if (item.kind === 'session') {
      const session = props.days[d!]?.sessions[s!];
      return [formatAd(item.date!, locale), session && `${t(`slot_${session.slot}`)} ${session.start}–${session.end}`].filter(Boolean).join(' · ');
    }
    if (item.kind === 'meal') {
      return `${formatAd(item.date!, locale)} · ${t('breakdown_plates', { plates: item.quantity, unit })}`;
    }
    if (item.kind === 'package') {
      const dates = props.lines[d!]?.dates ?? [];
      const counts = new Set(dates.map(date => headcount.get(date) ?? 0));
      return counts.size === 1
        ? t('breakdown_people_days', { people: [...counts][0]!, days: dates.length, unit })
        : t('breakdown_person_days', { count: item.quantity, days: dates.length, unit });
    }
    return t('breakdown_quantity', { quantity: item.quantity, unit });
  };
  const name = (item: Item) => item.description.trim() || t(`breakdown_unnamed_${item.kind}`);
  const groups = GROUPS.map(kind => ({ kind, items: preview.items.filter(item => item.kind === kind) })).filter(g => g.items.length > 0);
  const uncoded = preview.items.some(item => !item.chargeCodeId && item.grossMinor > 0n);
  const row = (label: React.ReactNode, value: string, className?: string) => (
    <tr className={className}>
      <th
        scope="row"
        className={cn(td, `text-right font-normal text-muted-foreground`)}
      >
        {label}
      </th>
      <td className={cn(td, 'w-40 text-right num whitespace-nowrap')}>{value}</td>
    </tr>
  );

  return (
    <section aria-labelledby="e-breakdown" className="max-w-3xl space-y-3">
      <div>
        <h3 id="e-breakdown" className="text-base font-semibold">{t('breakdown_title')}</h3>
        <p className="text-sm text-muted-foreground">{t('breakdown_hint')}</p>
      </div>
      <div className="overflow-x-auto rounded-md border bg-card">
        <table className="w-full text-sm">
          <caption className="sr-only">{t('breakdown_title')}</caption>
          {groups.length === 0 && (
            <tbody>
              <tr><td colSpan={2} className={cn(td, 'py-4 text-muted-foreground')}>{t('estimate_empty')}</td></tr>
            </tbody>
          )}
          {groups.map(group => (
            <tbody key={group.kind} className="border-b">
              <tr>
                <th
                  scope="colgroup"
                  colSpan={2}
                  className="
                    px-3 pt-3 pb-1 text-left text-xs font-medium
                    text-muted-foreground
                  "
                >
                  {t(`breakdown_group_${group.kind}`)}
                </th>
              </tr>
              {group.items.map(item => (
                <tr key={item.ref}>
                  <th scope="row" className={cn(td, 'text-left font-normal')}>
                    {name(item)}
                    <span className="
                      block text-xs text-muted-foreground tabular-nums
                    "
                    >
                      {detail(item)}
                    </span>
                    {item.lineDiscountMinor + item.eventDiscountMinor > 0n && (
                      <span className="block text-xs text-muted-foreground">
                        {t('breakdown_discount')}
                      </span>
                    )}
                  </th>
                  <td className={cn(td, 'w-40 text-right num whitespace-nowrap')}>
                    {money(item.grossMinor)}
                    {item.lineDiscountMinor + item.eventDiscountMinor > 0n && (
                      <span className="block text-xs text-muted-foreground">{money(-(item.lineDiscountMinor + item.eventDiscountMinor))}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
          <tfoot>
            {row(t('preview_charges'), money(preview.grossMinor))}
            {preview.discountMinor > 0n && row(t('preview_discounts'), money(-preview.discountMinor))}
            {row(t('preview_before_tax'), money(preview.netMinor))}
            {taxes.map(tax => (
              <tr key={`${tax.name}|${tax.rateBps}`}>
                <th
                  scope="row"
                  className={cn(td, `
                    text-right font-normal text-muted-foreground
                  `)}
                >
                  {tax.rateBps === null ? tax.name : t('estimate_tax', { name: tax.name, rate: bpsToPercent(tax.rateBps) })}
                </th>
                <td className={cn(td, 'w-40 text-right num whitespace-nowrap')}>{money(tax.amountMinor)}</td>
              </tr>
            ))}
            <tr className="border-t">
              <th
                scope="row"
                className={cn(td, `py-2.5 text-right text-base font-semibold`)}
              >
                {t('estimate_total')}
              </th>
              <td className={cn(td, `
                w-40 py-2.5 text-right num text-base font-semibold
                whitespace-nowrap
              `)}
              >
                {money(preview.netMinor + taxMinor)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
      {uncoded && <p className="text-sm text-signal-warn">{t('estimate_uncoded')}</p>}
    </section>
  );
}
