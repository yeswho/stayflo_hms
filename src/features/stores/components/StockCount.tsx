'use client';

import type { CountSheetView } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy } from '@/components/form/fieldProps';
import { SearchSelect } from '@/components/form/SearchSelect';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatCount, toDevanagariDigits } from '@/utils/nepali-date';
import { fromMilli, toMilli } from '@/utils/quantity';
import { CountStockInput } from '../model';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;

/** Thousandths from what was typed, or null while it isn't a quantity (blank is "not counted"). */
function milliOrNull(value: string): bigint | null {
  try {
    return toMilli(value);
  } catch {
    return null;
  }
}

/**
 * Stores → Count (Unit 15.4, FR-28.4): what one store holds or has held, with what StayFlo expects (and any
 * other item the count finds there, added from a search), a counted quantity for
 * each (blank: not counted), the difference as it is typed, and a reason once anything differs. Saving posts
 * each difference as an adjustment at average cost.
 */
export function StockCount(props: {
  sheet: CountSheetView;
  base: string;
  property: { propertySlug: string; propertyId: string };
  count: PropertyAction;
}) {
  const t = useTranslations('Stores');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const digits = (text: string) => (locale === 'ne' ? toDevanagariDigits(text) : text);
  const [counted, setCounted] = useState<Record<string, string>>({});
  const [reason, setReason] = useState('');
  // Items never in this store that the count found on its shelves, in the order they were added
  const [added, setAdded] = useState<string[]>([]);
  const [submissionKey] = useState(() => crypto.randomUUID());
  const nameOf = (row: { name: string; nameNe: string | null }) => (locale === 'ne' && row.nameNe ? row.nameNe : row.name);
  const found = added.map(id => props.sheet.others.find(item => item.id === id)!).map(item => ({ ...item, expected: '0' }));
  const rows = [...props.sheet.items, ...found].map((item) => {
    const typed = (counted[item.id] ?? '').trim();
    const milli = typed === '' ? null : milliOrNull(typed);
    const difference = milli === null ? null : milli - toMilli(item.expected);
    return { item, typed, milli, difference };
  });
  const entered = rows.filter(row => row.typed !== '');
  const differing = rows.filter(row => row.difference !== null && row.difference !== 0n);
  const form = useActionForm(
    CountStockInput,
    input => props.count({ ...props.property, input, idempotencyKey: submissionKey }),
    () => {
      router.push(props.base);
      router.refresh();
    },
    {
      detailKeys: ['accounts'],
      explain: (field) => {
        if (field === 'reason') {
          return t('error_count_reason');
        }
        if (field === 'lines') {
          return t('error_count_lines');
        }
        return field.endsWith('.counted') ? t('error_quantity') : undefined;
      },
      summary: fieldErrors => (fieldErrors.accounts ? t('error_accounts', { code: fieldErrors.accounts[1] ?? '1300' }) : undefined),
    },
  );
  const err = form.fieldErrors;
  // Server errors name lines by their place in what was sent, which is the entered rows in order
  const errorOf = (itemId: string) => {
    const index = entered.findIndex(row => row.item.id === itemId);
    return index === -1 ? undefined : err[`lines.${index}.counted`];
  };

  return (
    <form
      noValidate
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ storeId: props.sheet.store.id, reason, lines: entered.map(row => ({ itemId: row.item.id, counted: row.typed })) });
      }}
    >
      {rows.length === 0
        ? (
            <p className="
              rounded-md border border-dashed px-4 py-8 text-center text-sm
              text-muted-foreground
            "
            >
              {props.sheet.others.length === 0 ? t('no_items') : t('count_store_empty', { store: props.sheet.store.name })}
            </p>
          )
        : (
            <div className="overflow-x-auto rounded-md border bg-card">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('count_caption', { store: props.sheet.store.name })}</caption>
                <thead className="border-b text-left text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-4 py-2 font-medium">{t('col_item')}</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">{t('col_expected')}</th>
                    <th scope="col" className="w-36 px-4 py-2 font-medium">{t('col_counted')}</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">{t('col_difference')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rows.map(({ item, difference }) => {
                    const error = errorOf(item.id);
                    const inputId = `c-${item.id}`;
                    return (
                      <tr key={item.id}>
                        <th
                          scope="row"
                          className="px-4 py-2 text-left font-normal"
                        >
                          <label htmlFor={inputId}>{nameOf(item)}</label>
                          {error && (
                            <span
                              id={`${inputId}-error`}
                              className="block text-xs text-destructive"
                            >
                              {error}
                            </span>
                          )}
                        </th>
                        <td className="
                          px-4 py-2 text-right num whitespace-nowrap
                          text-muted-foreground
                        "
                        >
                          {`${digits(item.expected)} ${t(`unit_${item.unit}`)}`}
                        </td>
                        <td className="px-4 py-1.5">
                          <Input
                            id={inputId}
                            inputMode="decimal"
                            className="h-8 num"
                            value={counted[item.id] ?? ''}
                            aria-invalid={error ? true : undefined}
                            aria-describedby={error ? `${inputId}-error` : undefined}
                            onChange={e => setCounted(c => ({ ...c, [item.id]: e.target.value }))}
                          />
                        </td>
                        <td className={cn(`
                          px-4 py-2 text-right num whitespace-nowrap
                        `, difference !== null && difference < 0n && `
                          text-destructive
                        `, difference === 0n && `text-muted-foreground`)}
                        >
                          {difference === null ? '' : difference === 0n ? t('count_matched') : digits(`${difference > 0n ? '+' : '−'}${fromMilli(difference < 0n ? -difference : difference)}`)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

      {props.sheet.others.length > added.length && (
        <div className="max-w-sm space-y-1.5">
          <Label htmlFor="c-add">{t('count_add')}</Label>
          <SearchSelect
            id="c-add"
            value=""
            placeholder={t('count_add_placeholder')}
            aria-describedby="c-add-hint"
            options={props.sheet.others.filter(item => !added.includes(item.id)).map(item => ({
              value: item.id,
              label: nameOf(item),
              keywords: [item.name, item.nameNe],
              hint: t(`unit_${item.unit}`),
            }))}
            onChange={(id) => {
              setAdded(all => [...all, id]);
              // Straight to its counted box
              requestAnimationFrame(() => document.getElementById(`c-${id}`)?.focus());
            }}
          />
          <p id="c-add-hint" className="text-xs text-muted-foreground">{t('count_add_hint')}</p>
        </div>
      )}

      <div className="
        grid gap-4
        md:grid-cols-[1fr_auto] md:items-end
      "
      >
        <Field
          id="c-reason"
          label={t('count_reason')}
          hint={differing.length > 0 ? t('count_reason_needed', { count: formatCount(differing.length, locale) }) : t('count_reason_hint')}
          error={err.reason}
          required={differing.length > 0}
        >
          <Input id="c-reason" value={reason} aria-required={differing.length > 0} onChange={e => setReason(e.target.value)} {...describedBy('c-reason', err.reason, true)} />
        </Field>
        <div className="flex items-center gap-2">
          <Button type="button" variant="ghost" asChild>
            <Link href={props.base}>{t('cancel')}</Link>
          </Button>
          <Button type="submit" disabled={entered.length === 0} pending={form.pending}>
            {form.pending ? t('saving') : t('count_save', { count: formatCount(entered.length, locale) })}
          </Button>
        </div>
      </div>
      {(form.message || err.lines) && (
        <p
          role="alert"
          className="text-sm text-destructive"
        >
          {err.lines ?? form.message}
        </p>
      )}
    </form>
  );
}
