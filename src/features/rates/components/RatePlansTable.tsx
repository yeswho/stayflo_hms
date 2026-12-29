'use client';

import type { RatePlanRow } from './types';
import { useLocale, useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/utils/Helpers';
import { formatMoney, toMinor } from '@/utils/money';
import { toDevanagariDigits } from '@/utils/nepali-date';

const th = 'px-3 py-2 text-xs font-medium text-muted-foreground';
const td = 'px-3 py-2';
/** Secondary columns hidden on phones (rates are a desktop and tablet task, PRD §5). */
const wide = 'max-sm:hidden';
/** Repeated row actions stay quiet until hovered or focused. */
const editClass = `
  text-muted-foreground
  hover:text-foreground
  focus-visible:text-foreground
`;

/** Base plans each followed by the plans that follow them; derived rows are indented under their base. */
export function RatePlansTable(props: {
  plans: RatePlanRow[];
  currency: string;
  onEdit?: (plan: RatePlanRow) => void;
}) {
  const t = useTranslations('RatePlansPage');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const money = (amount: string) => formatMoney(toMinor(amount, props.currency), props.currency, locale);
  const digits = (text: string) => (locale === 'ne' ? toDevanagariDigits(text) : text);
  const codeOf = (id: string) => props.plans.find(plan => plan.id === id)?.code ?? '';
  const meals = { EP: t('meal_EP'), CP: t('meal_CP'), MAP: t('meal_MAP'), AP: t('meal_AP') };

  // A real minus sign for a reduction, so "−10 %" reads as a discount at a glance
  const sign = (value: string) => (value.startsWith('-') ? '−' : '+');
  const unsigned = (value: string) => value.replace(/^[-+]/, '');
  const adjustment = (plan: RatePlanRow) => plan.pricing.kind === 'percent'
    ? `${sign(plan.pricing.percent)}${digits(unsigned(plan.pricing.percent))} %`
    : plan.pricing.kind === 'amount'
      ? `${sign(plan.pricing.amount)}${money(unsigned(plan.pricing.amount))}`
      : null;

  const policy = (plan: RatePlanRow) => {
    const p = plan.cancellationPolicy;
    if (p.type === 'non_refundable') {
      return t('summary_non_refundable');
    }
    const before = p.before.unit === 'days' ? t('summary_days', { count: p.before.value }) : t('summary_hours', { count: p.before.value });
    const fee = p.fee.type === 'first_night'
      ? t('summary_fee_first_night')
      : p.fee.type === 'full_stay'
        ? t('summary_fee_full_stay')
        : p.fee.type === 'percent'
          ? t('summary_fee_percent', { percent: p.fee.percent })
          : money(p.fee.amount);
    return t('summary_free_until', { before, fee });
  };

  return (
    <div className="overflow-x-auto rounded-md border bg-card">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{t('plans_title')}</caption>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={th}>{t('column_code')}</th>
            <th scope="col" className={cn(th, 'w-full min-w-36')}>{t('column_name')}</th>
            <th scope="col" className={cn(th, 'whitespace-nowrap')}>{t('column_pricing')}</th>
            <th scope="col" className={cn(th, wide)}>{t('column_meals')}</th>
            <th scope="col" className={cn(th, wide, 'whitespace-nowrap')}>{t('column_cancellation')}</th>
            <th scope="col" className={cn(th, wide)}>{t('column_tax')}</th>
            {props.onEdit && (
              <th scope="col" className={th}>
                <span className="sr-only">{t('column_actions')}</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {props.plans.map((plan) => {
            const derived = plan.pricing.kind !== 'base';
            return (
              <tr
                key={plan.id}
                className={cn(`
                  border-b
                  last:border-0
                `, !plan.isActive && 'text-muted-foreground')}
              >
                <td className={cn(td, 'num font-medium whitespace-nowrap', derived && `
                  pl-7
                `)}
                >
                  {plan.code}
                </td>
                <th scope="row" className={cn(td, 'font-normal')}>
                  <span className="flex items-center gap-2">
                    {plan.name}
                    {plan.bookableOnline && plan.isActive && (
                      <Badge variant="outline" className="font-normal">{t('online')}</Badge>
                    )}
                    {plan.isPrivate && (
                      <Badge variant="outline" className="font-normal">{t('private')}</Badge>
                    )}
                    {!plan.isActive && (
                      <Badge
                        variant="outline"
                        className="font-normal text-muted-foreground"
                      >
                        {t('inactive')}
                      </Badge>
                    )}
                  </span>
                </th>
                <td className={cn(td, 'whitespace-nowrap')}>
                  {plan.pricing.kind !== 'base'
                    ? (
                        <>
                          <span className="text-muted-foreground">{t('follows', { code: codeOf(plan.pricing.parentId) })}</span>
                          {' '}
                          <span className="num">{adjustment(plan)}</span>
                        </>
                      )
                    : t('base')}
                </td>
                <td className={cn(td, wide)}>
                  <abbr
                    title={meals[plan.mealPlan]}
                    className="num no-underline"
                  >
                    {plan.mealPlan}
                  </abbr>
                </td>
                <td className={cn(td, wide, 'whitespace-nowrap')}>{policy(plan)}</td>
                <td className={cn(td, wide, 'whitespace-nowrap')}>{plan.taxInclusive ? t('tax_included') : t('tax_added')}</td>
                {props.onEdit && (
                  <td className="p-1 text-right">
                    <Button variant="ghost" size="sm" className={editClass} aria-label={t('edit_label', { code: plan.code })} onClick={() => props.onEdit!(plan)}>
                      {t('edit')}
                    </Button>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
