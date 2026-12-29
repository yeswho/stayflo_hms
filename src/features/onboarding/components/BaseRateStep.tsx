'use client';

import type { ActionCall, ActionResult } from '@/server/action';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { SetBaseRateInput } from '../model';

/**
 * The base rate step: one nightly price per room type, on the property's first base plan (created as BAR when
 * there is none), from the business date to the end of the sellable horizon.
 */
export function BaseRateStep(props: {
  property: { propertySlug: string; propertyId: string };
  types: { id: string; code: string; name: string }[];
  currency: string;
  /** The plan's current prices as typed decimals, by room type; null when there is no base plan yet. */
  current: { code: string; taxInclusive: boolean; prices: Record<string, string> } | null;
  /** The first night and the last night the prices cover, already formatted. */
  range: { from: string; to: string };
  setBaseRate: (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
  next: string;
}) {
  const t = useTranslations('SetupPage');
  const router = useRouter();
  const [prices, setPrices] = useState<Record<string, string>>(() => ({ ...props.current?.prices }));
  const [taxInclusive, setTaxInclusive] = useState(props.current?.taxInclusive ?? true);
  // Set once the prices are saved. The button's transition also waits for the next step to load, so the
  // button would keep saying "saving" while that loads. It goes by this flag instead, and the link
  // underneath still works if the page load stalls.
  const [saved, setSaved] = useState(false);
  const form = useActionForm(
    SetBaseRateInput,
    input => props.setBaseRate({ ...props.property, input }),
    () => {
      setSaved(true);
      // The setup page is rendered for each request, so this load reads the new prices; no refresh needed
      router.push(props.next);
    },
    { explain: (field, reason) => (reason === undefined && field.startsWith('prices') ? t('invalid_price') : undefined) },
  );
  // A price per row: the Zod path is prices.<index>.amount
  const errorFor = (index: number) => form.fieldErrors[`prices.${index}.amount`] ?? form.fieldErrors[`prices.${index}`];

  return (
    <form
      noValidate
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ taxInclusive, prices: props.types.map(type => ({ roomTypeId: type.id, amount: prices[type.id] ?? '' })) });
      }}
    >
      <p className="text-sm text-muted-foreground">
        {t(props.current ? 'base_rate_existing' : 'base_rate_new', { code: props.current?.code ?? 'BAR', from: props.range.from, to: props.range.to })}
      </p>

      <div className="space-y-4">
        {props.types.map((type, index) => (
          <Field key={type.id} id={`rate-${type.id}`} label={`${type.code} · ${type.name}`} error={errorFor(index)}>
            <div className="flex items-center gap-2">
              <Input
                id={`rate-${type.id}`}
                className="w-40 text-right num"
                inputMode="decimal"
                autoComplete="off"
                autoFocus={index === 0}
                value={prices[type.id] ?? ''}
                onChange={event => setPrices(current => ({ ...current, [type.id]: event.target.value }))}
                {...describedBy(`rate-${type.id}`, errorFor(index))}
              />
              <span className="num text-sm text-muted-foreground">{t('per_night', { currency: props.currency })}</span>
            </div>
          </Field>
        ))}
      </div>

      <label className="flex items-start gap-3 text-sm">
        {/* An existing plan keeps its own setting: the rate plans page changes it */}
        <input
          type="checkbox"
          className="
            mt-0.5 size-4 accent-foreground
            disabled:opacity-60
          "
          checked={taxInclusive}
          disabled={props.current !== null}
          onChange={event => setTaxInclusive(event.target.checked)}
        />
        <span>
          <span className="block font-medium">{t('tax_inclusive')}</span>
          <span className="block text-muted-foreground">{t(props.current ? 'tax_inclusive_fixed' : 'tax_inclusive_hint', { code: props.current?.code ?? '' })}</span>
        </span>
      </label>

      <div className="flex items-center gap-3 border-t pt-5">
        <Button type="submit" pending={form.pending && !saved} disabled={saved}>{t('save_rate')}</Button>
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        {saved && (
          <p role="status" className="text-sm text-muted-foreground">
            {t.rich('saved_next', { link: chunks => (
              <Link
                className="
                  underline underline-offset-4
                  hover:text-foreground
                "
                href={props.next}
              >
                {chunks}
              </Link>
            ) })}
          </p>
        )}
      </div>
    </form>
  );
}
