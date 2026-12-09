'use client';

import type { RoomTypeRow } from './types';
import type { ActionResult } from '@/server/action';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CreateRoomTypeInput } from '../model';
import { describedBy } from './formHelpers';
import { useActionForm } from './useActionForm';

const COUNTS = ['maxOccupancy', 'baseOccupancy', 'maxAdults', 'maxChildren'] as const;

/** Create (no `initial`) or edit a room type. Numbers stay strings while typing. */
export function RoomTypeForm(props: {
  initial?: RoomTypeRow;
  onSubmit: (input: Record<string, unknown>) => Promise<ActionResult<unknown>>;
  onSaved: () => void;
  footer?: React.ReactNode;
}) {
  const t = useTranslations('RoomsPage');
  const [values, setValues] = useState({
    code: props.initial?.code ?? '',
    name: props.initial?.name ?? '',
    maxOccupancy: String(props.initial?.maxOccupancy ?? 2),
    baseOccupancy: String(props.initial?.baseOccupancy ?? 2),
    maxAdults: String(props.initial?.maxAdults ?? 2),
    maxChildren: String(props.initial?.maxChildren ?? 0),
    sort: String(props.initial?.sort ?? 0),
  });
  const form = useActionForm(CreateRoomTypeInput, input => props.onSubmit(input), props.onSaved);
  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement>) =>
    setValues(current => ({ ...current, [key]: event.target.value }));

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    form.submit({
      ...values,
      ...Object.fromEntries([...COUNTS, 'sort'].map(key => [key, values[key as keyof typeof values] === '' ? Number.NaN : Number(values[key as keyof typeof values])])),
    });
  };
  const err = form.fieldErrors;

  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-5 overflow-y-auto px-5 pb-5">
        <div className="grid grid-cols-[7rem_1fr] gap-3">
          <Field id="rt-code" label={t('field_code')} error={err.code}>
            <Input
              id="rt-code"
              className="num uppercase"
              autoFocus
              autoComplete="off"
              maxLength={10}
              value={values.code}
              onChange={set('code')}
              {...describedBy('rt-code', err.code, !err.code)}
            />
          </Field>
          <Field id="rt-name" label={t('field_name')} error={err.name}>
            <Input id="rt-name" maxLength={80} value={values.name} onChange={set('name')} {...describedBy('rt-name', err.name)} />
          </Field>
        </div>
        {!err.code && (
          <p
            id="rt-code-hint"
            className="-mt-3 text-xs text-muted-foreground"
          >
            {t('code_hint')}
          </p>
        )}

        <fieldset className="space-y-3" aria-describedby="rt-occupancy-hint">
          <legend className="mb-3 text-sm font-medium">{t('occupancy')}</legend>
          <div className="grid grid-cols-2 gap-3">
            {COUNTS.map(key => (
              <Field key={key} id={`rt-${key}`} label={t(`field_${key}`)} error={err[key]}>
                <Input
                  id={`rt-${key}`}
                  className="num"
                  type="number"
                  inputMode="numeric"
                  min={key === 'maxChildren' ? 0 : 1}
                  max={20}
                  value={values[key]}
                  onChange={set(key)}
                  {...describedBy(`rt-${key}`, err[key])}
                />
              </Field>
            ))}
          </div>
          <p id="rt-occupancy-hint" className="text-xs text-muted-foreground">{t('occupancy_hint')}</p>
        </fieldset>

        <Field id="rt-sort" label={t('field_sort')} hint={t('sort_hint')} error={err.sort}>
          <Input id="rt-sort" className="w-28 num" type="number" inputMode="numeric" min={0} value={values.sort} onChange={set('sort')} {...describedBy('rt-sort', err.sort, true)} />
        </Field>
      </div>

      <div className="flex items-center gap-3 border-t px-5 py-4">
        <Button type="submit" disabled={form.pending}>{props.initial ? t('save') : t('create_type')}</Button>
        {props.footer}
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
      </div>
    </form>
  );
}
