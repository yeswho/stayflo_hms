'use client';

import type { LineKind } from '../model';
import type { EventFormOptions } from '../queries';
import type { DiscountDraft, LineDraft } from './drafts';
import { Plus, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass } from '@/components/form/fieldProps';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/utils/Helpers';
import { formatAd } from '@/utils/nepali-date';
import { LINE_KINDS, MAX_EVENT_LINES } from '../model';
import { newLine } from './drafts';

/** A discount's three fields: none, a percentage or an amount, and its reason. Shared with the whole-event discount. */
export function DiscountFields(props: { id: string; path: string; value: DiscountDraft; currency: string; errors: Record<string, string | undefined>; onChange: (d: DiscountDraft) => void }) {
  const t = useTranslations('Events');
  const err = (field: string) => props.errors[`${props.path}.${field}`];
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Field
        id={`${props.id}-kind`}
        label={t('field_discount')}
        className="w-40 space-y-1.5"
      >
        <select id={`${props.id}-kind`} className={selectClass} value={props.value.kind} onChange={event => props.onChange({ ...props.value, kind: event.target.value as DiscountDraft['kind'] })}>
          <option value="">{t('discount_none')}</option>
          <option value="percent">{t('discount_percent')}</option>
          <option value="amount">{t('discount_amount', { currency: props.currency })}</option>
        </select>
      </Field>
      {props.value.kind !== '' && (
        <>
          <Field
            id={`${props.id}-value`}
            label={props.value.kind === 'percent' ? t('field_discount_percent') : t('field_discount_amount', { currency: props.currency })}
            error={err('value')}
            className="w-28 space-y-1.5"
          >
            <Input id={`${props.id}-value`} className="text-right num" inputMode="decimal" value={props.value.value} onChange={event => props.onChange({ ...props.value, value: event.target.value })} {...describedBy(`${props.id}-value`, err('value'))} />
          </Field>
          <Field
            id={`${props.id}-reason`}
            label={t('field_discount_reason')}
            error={err('reason')}
            className="min-w-48 flex-1 space-y-1.5"
          >
            <Input id={`${props.id}-reason`} maxLength={200} value={props.value.reason} placeholder={t('discount_reason_example')} onChange={event => props.onChange({ ...props.value, reason: event.target.value })} {...describedBy(`${props.id}-reason`, err('reason'))} />
          </Field>
        </>
      )}
    </div>
  );
}

/**
 * The event's other charges (Unit 14.3, FR-27.2): per-person packages over the days they cover, extras and
 * other charges, each under a charge code and optionally discounted. Opens by default for the types that
 * usually have them; any event can open it.
 */
export function ChargesSection(props: {
  lines: LineDraft[];
  dates: string[];
  options: EventFormOptions;
  currency: string;
  errors: Record<string, string | undefined>;
  readOnly: boolean;
  open: boolean;
  onOpen: () => void;
  onChange: (lines: LineDraft[]) => void;
}) {
  const t = useTranslations('Events');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const set = (i: number, patch: Partial<LineDraft>) => props.onChange(props.lines.map((line, j) => (j === i ? { ...line, ...patch } : line)));
  const focusLater = (target: string) => requestAnimationFrame(() => document.getElementById(target)?.focus());
  const add = (kind: LineKind) => {
    props.onChange([...props.lines, newLine(kind, props.options, props.dates)]);
    focusLater(`e-line-${props.lines.length}-description`);
  };

  return (
    <section aria-labelledby="e-charges" className="space-y-3">
      <div>
        <h3 id="e-charges" className="text-base font-semibold">{t('section_charges')}</h3>
        <p className="text-sm text-muted-foreground">{t('charges_hint', { currency: props.currency })}</p>
      </div>
      {!props.open
        ? (!props.readOnly && (
            <Button type="button" size="sm" variant="outline" onClick={props.onOpen}>
              <Plus aria-hidden="true" />
              {t('open_charges')}
            </Button>
          ))
        : (
            <>
              {props.lines.length > 0 && (
                <ol className="divide-y rounded-md border bg-card">
                  {props.lines.map((line, i) => {
                    const id = `e-line-${i}`;
                    const path = `lines.${i}`;
                    const err = (field: string) => props.errors[`${path}.${field}`];
                    const known = props.options.chargeCodes.some(c => c.id === line.chargeCodeId);
                    return (
                      // Lines have no id of their own while editing: the position is the identity
                      // eslint-disable-next-line react/no-array-index-key
                      <li key={i} className="space-y-3 p-4" aria-label={t('line_n', { n: i + 1, kind: t(`line_${line.kind}`) })}>
                        <div className="flex flex-wrap items-end gap-3">
                          <Field
                            id={`${id}-kind`}
                            label={t('field_line_kind')}
                            className="w-36 space-y-1.5"
                          >
                            <select
                              id={`${id}-kind`}
                              className={selectClass}
                              value={line.kind}
                              onChange={(event) => {
                                const kind = event.target.value as LineKind;
                                set(i, { kind, dates: kind === 'package' ? (line.dates.length > 0 ? line.dates : props.dates) : [], chargeCodeId: props.options.defaultCodes[kind] ?? line.chargeCodeId });
                              }}
                            >
                              {LINE_KINDS.map(kind => <option key={kind} value={kind}>{t(`line_${kind}`)}</option>)}
                            </select>
                          </Field>
                          <Field
                            id={`${id}-description`}
                            label={t('field_line_description')}
                            error={err('description')}
                            className="min-w-48 flex-1 space-y-1.5"
                          >
                            <Input id={`${id}-description`} maxLength={120} value={line.description} placeholder={t(`line_${line.kind}_example`)} onChange={event => set(i, { description: event.target.value })} {...describedBy(`${id}-description`, err('description'))} />
                          </Field>
                          <Field
                            id={`${id}-code`}
                            label={t('field_charge_code')}
                            error={err('chargeCodeId')}
                            className="w-48 space-y-1.5"
                          >
                            <select id={`${id}-code`} className={selectClass} value={line.chargeCodeId} onChange={event => set(i, { chargeCodeId: event.target.value })} {...describedBy(`${id}-code`, err('chargeCodeId'))}>
                              {!known && <option value="">{t('choose_charge_code')}</option>}
                              {props.options.chargeCodes.map(c => <option key={c.id} value={c.id}>{`${c.code} · ${c.name}`}</option>)}
                            </select>
                          </Field>
                          {line.kind !== 'package' && (
                            <Field
                              id={`${id}-quantity`}
                              label={t('field_quantity')}
                              error={err('quantity')}
                              className="w-24 space-y-1.5"
                            >
                              <Input
                                id={`${id}-quantity`}
                                className="text-right num"
                                type="number"
                                inputMode="numeric"
                                min={1}
                                max={10000}
                                value={line.quantity}
                                onChange={event => set(i, { quantity: event.target.value })}
                                {...describedBy(`${id}-quantity`, err('quantity'))}
                              />
                            </Field>
                          )}
                          <Field
                            id={`${id}-price`}
                            label={line.kind === 'package' ? t('field_price_person_day', { currency: props.currency }) : t('field_unit_price', { currency: props.currency })}
                            error={err('price')}
                            className="w-36 space-y-1.5"
                          >
                            <Input id={`${id}-price`} className="text-right num" inputMode="decimal" value={line.price} onChange={event => set(i, { price: event.target.value })} {...describedBy(`${id}-price`, err('price'))} />
                          </Field>
                          {!props.readOnly && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              className="ml-auto"
                              aria-label={t('remove_line', { name: line.description || t(`line_${line.kind}`) })}
                              onClick={() => {
                                props.onChange(props.lines.filter((_, j) => j !== i));
                                focusLater('e-charges-add');
                              }}
                            >
                              <X aria-hidden="true" />
                            </Button>
                          )}
                        </div>
                        {line.kind === 'package' && (
                          <fieldset aria-describedby={err('dates') ? `${id}-dates-error` : undefined}>
                            <legend className="mb-1.5 text-sm font-medium">{t('field_package_days')}</legend>
                            <div className="flex flex-wrap gap-x-4 gap-y-2">
                              {props.dates.map(date => (
                                <label
                                  key={date}
                                  className="flex items-center gap-2 text-sm"
                                >
                                  <input
                                    type="checkbox"
                                    className="size-4 accent-primary"
                                    checked={line.dates.includes(date)}
                                    onChange={event => set(i, { dates: event.target.checked ? [...line.dates, date].sort() : line.dates.filter(d => d !== date) })}
                                  />
                                  <span className="num">{formatAd(date, locale)}</span>
                                </label>
                              ))}
                            </div>
                            {err('dates') && (
                              <p
                                id={`${id}-dates-error`}
                                role="alert"
                                className="mt-1 text-xs text-destructive"
                              >
                                {err('dates')}
                              </p>
                            )}
                          </fieldset>
                        )}
                        <DiscountFields id={`${id}-discount`} path={`${path}.discount`} value={line.discount} currency={props.currency} errors={props.errors} onChange={discount => set(i, { discount })} />
                      </li>
                    );
                  })}
                </ol>
              )}
              {!props.readOnly && (
                <div
                  id="e-charges-add"
                  tabIndex={-1}
                  className={cn(`flex flex-wrap gap-2`, props.lines.length === 0 && `
                    pt-1
                  `)}
                >
                  {LINE_KINDS.map(kind => (
                    <Button key={kind} type="button" size="sm" variant="outline" disabled={props.lines.length >= MAX_EVENT_LINES} onClick={() => add(kind)}>
                      <Plus aria-hidden="true" />
                      {t(`add_line_${kind}`)}
                    </Button>
                  ))}
                </div>
              )}
            </>
          )}
    </section>
  );
}
