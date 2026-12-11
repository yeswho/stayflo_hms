'use client';

import type { QuoteProblem } from '../quote';
import type { AvailabilityResult } from './types';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { ChevronDown } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Fragment, useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy } from '@/components/form/fieldProps';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { cn } from '@/utils/Helpers';
import { divRoundHalfUp } from '@/utils/money';
import { adToBs, formatAd, formatBs, isAdInBsRange } from '@/utils/nepali-date';
import { AvailabilitySearchInput, MAX_SEARCH_NIGHTS } from '../model';
import { plainAmount } from './gridHelpers';

export type AvailabilityQuery = { arrival: string; departure: string; adults: string; children: string };

type Errors = Partial<Record<keyof AvailabilityQuery, string>>;

/**
 * Availability search (PRD FR-4.5): dates and guests in, each room type's rooms left and every plan's
 * price for the stay out, or why the plan can't be sold. The host owns the search (URL on the
 * availability page, local state in the booking form) and may let the user pick an offer.
 */
export function AvailabilityPanel(props: {
  query: AvailabilityQuery;
  result: AvailabilityResult | null;
  businessDate: string;
  horizonEnd: string;
  calendar: FiscalCalendar;
  onSearch: (query: AvailabilityQuery) => void;
  /** Offers become selectable when given (the booking form, Unit 2.2). */
  onSelect?: (choice: { roomTypeId: string; ratePlanId: string }) => void;
  /** The offer currently chosen by the host, shown as pressed. */
  selected?: { roomTypeId: string; ratePlanId: string } | null;
  /** Shown instead of results when nothing can be quoted yet (no room types or plans). */
  empty?: React.ReactNode;
  /** The arrival can't change (a walk-in arrives on the business date, Unit 2.7). */
  arrivalFixed?: boolean;
  /** Shown above the results when no plan can be sold because nights have no price in the rate grid. */
  unpriced?: React.ReactNode;
}) {
  const t = useTranslations('AvailabilityPage');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const [values, setValues] = useState(props.query);
  const [errors, setErrors] = useState<Errors>({});
  const [open, setOpen] = useState<string | null>(null);
  const set = (key: keyof AvailabilityQuery) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setValues(current => ({ ...current, [key]: event.target.value }));
  // Literal keys, so the i18n check sees every one
  const meals = { EP: t('meal_EP'), CP: t('meal_CP'), MAP: t('meal_MAP'), AP: t('meal_AP') };
  const date = (ad: string) => formatAd(ad, locale);
  const bsHint = (ad: string) => {
    try {
      return props.calendar === 'nepal' && isAdInBsRange(ad) ? formatBs(adToBs(ad), { locale }) : undefined;
    } catch {
      return undefined;
    }
  };
  let nights = 0;
  try {
    nights = Math.max(0, daysBetween(values.arrival, values.departure));
  } catch {}

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const parsed = AvailabilitySearchInput.safeParse(values);
    if (parsed.success) {
      setErrors({});
      props.onSearch(values);
      return;
    }
    const next: Errors = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0] as keyof AvailabilityQuery;
      next[field] ??= field === 'arrival'
        ? t('invalid_arrival')
        : field === 'departure'
          ? (values.departure && values.arrival && values.departure > values.arrival ? t('invalid_too_long', { max: MAX_SEARCH_NIGHTS }) : t('invalid_departure'))
          : field === 'adults' ? t('invalid_adults') : t('invalid_children');
    }
    setErrors(next);
  };

  /** One line per reason, with the nights it applies to grouped. */
  const reasons = (problems: QuoteProblem[]) => {
    const nightsOf = (reason: 'stop_sell' | 'no_price') =>
      problems.filter(p => p.reason === reason).map(p => date((p as { night: string }).night)).join(', ');
    const lines: string[] = [];
    for (const problem of problems) {
      switch (problem.reason) {
        case 'occupancy':
          lines.push(problem.limit === 'max_occupancy'
            ? t('reason_max_occupancy', { value: problem.value })
            : problem.limit === 'max_adults' ? t('reason_max_adults', { value: problem.value }) : t('reason_max_children', { value: problem.value }));
          break;
        case 'min_los':
          lines.push(t('reason_min_los', { value: problem.value, date: date(problem.night) }));
          break;
        case 'max_los':
          lines.push(t('reason_max_los', { value: problem.value, date: date(problem.night) }));
          break;
        case 'cta':
          lines.push(t('reason_cta', { date: date(problem.night) }));
          break;
        case 'ctd':
          lines.push(t('reason_ctd', { date: date(problem.night) }));
          break;
        case 'stop_sell': {
          const line = t('reason_stop_sell', { dates: nightsOf('stop_sell') });
          if (!lines.includes(line)) {
            lines.push(line);
          }
          break;
        }
        case 'no_price': {
          const line = t('reason_no_price', { dates: nightsOf('no_price') });
          if (!lines.includes(line)) {
            lines.push(line);
          }
          break;
        }
      }
    }
    return lines;
  };

  const result = props.result;
  const currency = result?.ok ? result.currency : '';
  const money = (minor: bigint) => plainAmount(minor, currency, locale);
  const columns = props.onSelect ? 5 : 4;

  return (
    <div className="space-y-6">
      <form
        noValidate
        onSubmit={submit}
        aria-label={t('search_label')}
        className="flex flex-wrap items-start gap-3"
      >
        <Field id="av-arrival" label={t('field_arrival')} hint={bsHint(values.arrival)} error={errors.arrival}>
          <Input
            id="av-arrival"
            type="date"
            className="w-40 num"
            min={props.businessDate}
            max={props.arrivalFixed ? props.businessDate : props.horizonEnd}
            readOnly={props.arrivalFixed}
            value={values.arrival}
            onChange={(event) => {
              const arrival = event.target.value;
              // Keep at least one night while typing: move the departure along when the arrival passes it
              setValues(current => ({ ...current, arrival, departure: arrival && current.departure <= arrival ? addDays(arrival, 1) : current.departure }));
            }}
            {...describedBy('av-arrival', errors.arrival, Boolean(bsHint(values.arrival)))}
          />
        </Field>
        <Field id="av-departure" label={t('field_departure')} hint={bsHint(values.departure)} error={errors.departure}>
          <Input
            id="av-departure"
            type="date"
            className="w-40 num"
            min={values.arrival ? addDays(values.arrival, 1) : props.businessDate}
            value={values.departure}
            onChange={set('departure')}
            {...describedBy('av-departure', errors.departure, Boolean(bsHint(values.departure)))}
          />
        </Field>
        <Field id="av-adults" label={t('field_adults')} error={errors.adults}>
          <Input
            id="av-adults"
            type="number"
            inputMode="numeric"
            min={1}
            max={20}
            className="w-20 num"
            value={values.adults}
            onChange={set('adults')}
            {...describedBy('av-adults', errors.adults)}
          />
        </Field>
        <Field id="av-children" label={t('field_children')} error={errors.children}>
          <Input
            id="av-children"
            type="number"
            inputMode="numeric"
            min={0}
            max={20}
            className="w-20 num"
            value={values.children}
            onChange={set('children')}
            {...describedBy('av-children', errors.children)}
          />
        </Field>
        <div className="space-y-1.5">
          {/* Aligns the button with the inputs, under an empty label row */}
          <span aria-hidden className="block h-3.5" />
          <Button type="submit">{t('search')}</Button>
          <p className="num text-xs text-muted-foreground">{nights > 0 ? t('nights', { count: nights }) : ' '}</p>
        </div>
      </form>

      {/* Always mounted so a new search is announced */}
      <p role="status" className="sr-only">
        {result?.ok ? t('status_results', { types: result.types.length, nights: result.nights }) : ''}
      </p>

      {result && !result.ok && (
        <p className="text-sm">
          {result.reason === 'past' ? t('error_past', { date: date(result.date) }) : t('error_beyond_horizon', { date: date(result.date) })}
        </p>
      )}

      {result?.ok && (result.types.length === 0 || result.types.every(type => type.plans.length === 0)) && props.empty}

      {result?.ok
        && result.types.some(type => type.plans.length > 0)
        && result.types.every(type => type.plans.every(plan => !plan.quote.ok))
        && result.types.some(type => type.plans.some(plan => !plan.quote.ok && plan.quote.problems.some(p => p.reason === 'no_price')))
        && props.unpriced}

      {result?.ok && result.types.length > 0 && result.types.some(type => type.plans.length > 0) && (
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="w-full text-sm">
            <caption className="sr-only">{t('results_caption', { nights: result.nights })}</caption>
            <thead className="
              border-b bg-muted/40 text-xs text-muted-foreground
            "
            >
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-medium">{t('column_plan')}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t('column_per_night', { currency })}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t('column_total', { currency, count: result.nights })}</th>
                <th scope="col" className="w-0 px-3 py-2">
                  <span className="sr-only">
                    {t('column_details')}
                  </span>
                </th>
                {props.onSelect && (
                  <th scope="col" className="w-0 px-3 py-2">
                    <span className="sr-only">
                      {t('column_select')}
                    </span>
                  </th>
                )}
              </tr>
            </thead>
            {result.types.map(type => (
              <tbody
                key={type.id}
                className="
                  border-b
                  last:border-0
                "
              >
                <tr className="bg-muted/40">
                  <th
                    scope="colgroup"
                    colSpan={columns}
                    className="px-3 py-2 text-left font-normal"
                  >
                    <div className="
                      flex flex-wrap items-baseline justify-between gap-x-4
                    "
                    >
                      <span>
                        <span className="num font-medium">{type.code}</span>
                        <span className="ml-2">{type.name}</span>
                      </span>
                      <span className={cn('num', type.remaining === 0
                        ? `font-medium text-destructive`
                        : `text-muted-foreground`)}
                      >
                        {type.remaining === 0
                          ? t('sold_out')
                          : type.overbooking ? t('left_overbooking', { count: type.remaining }) : t('left', { count: type.remaining })}
                      </span>
                    </div>
                  </th>
                </tr>
                {type.plans.length === 0 && (
                  <tr>
                    <td
                      colSpan={columns}
                      className="px-3 py-2 text-muted-foreground"
                    >
                      {t('no_plans')}
                    </td>
                  </tr>
                )}
                {type.plans.map((plan) => {
                  const key = `${type.id}|${plan.id}`;
                  const quote = plan.quote;
                  const expanded = open === key;
                  const muted = type.remaining === 0;
                  return (
                    <Fragment key={plan.id}>
                      <tr className="border-t align-top">
                        <th
                          scope="row"
                          className="py-2 pr-3 pl-7 text-left font-normal"
                        >
                          <span className="num">{plan.code}</span>
                          <span className="
                            ml-2 text-muted-foreground
                            max-sm:hidden
                          "
                          >
                            {plan.name}
                          </span>
                          <abbr
                            title={meals[plan.mealPlan]}
                            className="
                              ml-2 num text-xs text-muted-foreground
                              no-underline
                            "
                          >
                            {plan.mealPlan}
                          </abbr>
                          {!quote.ok && (
                            <ul className="
                              mt-1 space-y-0.5 text-xs text-muted-foreground
                            "
                            >
                              {reasons(quote.problems).map(line => <li key={line}>{line}</li>)}
                            </ul>
                          )}
                        </th>
                        {quote.ok
                          ? (
                              <>
                                <td className={cn(`
                                  px-3 py-2 text-right num whitespace-nowrap
                                `, muted && `text-muted-foreground`)}
                                >
                                  {money(divRoundHalfUp(quote.subtotalMinor, BigInt(quote.nights.length)))}
                                </td>
                                <td className={cn(`
                                  px-3 py-2 text-right num font-medium
                                  whitespace-nowrap
                                `, muted && `font-normal text-muted-foreground`)}
                                >
                                  {money(quote.totalMinor)}
                                </td>
                                <td className="p-1 text-right">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    aria-expanded={expanded}
                                    aria-controls={expanded ? `av-detail-${key}` : undefined}
                                    onClick={() => setOpen(expanded ? null : key)}
                                  >
                                    {t('show_nights')}
                                    <ChevronDown
                                      aria-hidden
                                      className={cn(`size-4`, expanded && `
                                        rotate-180
                                      `)}
                                    />
                                    <span className="sr-only">{` ${type.code} ${plan.code}`}</span>
                                  </Button>
                                </td>
                              </>
                            )
                          : (
                              <>
                                <td className="
                                  px-3 py-2 text-right text-muted-foreground
                                "
                                >
                                  <span aria-hidden>–</span>
                                  <span className="sr-only">{t('not_sellable')}</span>
                                </td>
                                <td
                                  aria-hidden
                                  className="
                                    px-3 py-2 text-right text-muted-foreground
                                  "
                                >
                                  –
                                </td>
                                <td />
                              </>
                            )}
                        {props.onSelect && (
                          <td className="p-1 pr-2 text-right">
                            {quote.ok && type.remaining > 0 && (
                              <Button
                                type="button"
                                size="sm"
                                variant={props.selected?.roomTypeId === type.id && props.selected.ratePlanId === plan.id ? 'default' : 'outline'}
                                aria-pressed={props.selected?.roomTypeId === type.id && props.selected.ratePlanId === plan.id}
                                onClick={() => props.onSelect!({ roomTypeId: type.id, ratePlanId: plan.id })}
                              >
                                {props.selected?.roomTypeId === type.id && props.selected.ratePlanId === plan.id ? t('selected') : t('select')}
                                <span className="sr-only">{` ${type.code} ${plan.code}`}</span>
                              </Button>
                            )}
                          </td>
                        )}
                      </tr>
                      {quote.ok && expanded && (
                        <tr id={`av-detail-${key}`}>
                          <td colSpan={columns} className="py-2 pr-3 pl-7">
                            <table className="text-xs">
                              <caption className="sr-only">{t('detail_caption', { type: type.code, plan: plan.code })}</caption>
                              <thead className="text-muted-foreground">
                                <tr>
                                  <th
                                    scope="col"
                                    className="py-1 pr-6 text-left font-medium"
                                  >
                                    {t('detail_night')}
                                  </th>
                                  <th
                                    scope="col"
                                    className="py-1 pr-6 text-right font-medium"
                                  >
                                    {t('detail_room')}
                                  </th>
                                  <th
                                    scope="col"
                                    className="py-1 pr-6 text-right font-medium"
                                  >
                                    {t('detail_extras')}
                                  </th>
                                  <th
                                    scope="col"
                                    className="py-1 text-right font-medium"
                                  >
                                    {t('detail_total')}
                                  </th>
                                </tr>
                              </thead>
                              <tbody>
                                {quote.nights.map(night => (
                                  <tr key={night.night}>
                                    <th
                                      scope="row"
                                      className="
                                        py-0.5 pr-6 text-left num font-normal
                                      "
                                    >
                                      <time dateTime={night.night}>{date(night.night)}</time>
                                    </th>
                                    <td className="py-0.5 pr-6 text-right num">{money(night.roomMinor)}</td>
                                    <td className="py-0.5 pr-6 text-right num">{night.extrasMinor > 0n ? money(night.extrasMinor) : '–'}</td>
                                    <td className="py-0.5 text-right num">{money(night.totalMinor)}</td>
                                  </tr>
                                ))}
                                {quote.taxes.map(line => (
                                  <tr key={line.taxCodeId}>
                                    <th
                                      scope="row"
                                      colSpan={3}
                                      className="
                                        py-0.5 pr-6 text-left font-normal
                                      "
                                    >
                                      {line.name}
                                    </th>
                                    <td className="py-0.5 text-right num">{money(line.amountMinor)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                            <p className="mt-1.5 text-xs text-muted-foreground">
                              {plan.taxInclusive ? t('taxes_included') : quote.taxes.length === 0 ? t('taxes_none') : t('taxes_added')}
                            </p>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            ))}
          </table>
        </div>
      )}
      {result?.ok && result.types.length > 0 && result.types.some(type => type.plans.length > 0) && (
        <p className="text-xs text-muted-foreground">{t('legend')}</p>
      )}
    </div>
  );
}
