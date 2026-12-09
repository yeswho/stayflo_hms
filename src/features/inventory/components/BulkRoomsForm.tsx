'use client';

import type { RoomTypeRow } from './types';
import type { ActionResult } from '@/server/action';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { BulkAddRoomsInput, bulkRoomNumbers, BulkRoomRange } from '../model';
import { describedBy, selectClass, splitFeatures } from './formHelpers';
import { TypeOptions } from './RoomForm';
import { useActionForm } from './useActionForm';

const toInt = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : Number.NaN);

/** Adds a numbered range of rooms of one type (e.g. 101–120 on floor 1), with a live preview. */
export function BulkRoomsForm(props: {
  types: RoomTypeRow[];
  defaultTypeId?: string;
  onSubmit: (input: Record<string, unknown>) => Promise<ActionResult<unknown>>;
  onSaved: (count: number) => void;
}) {
  const t = useTranslations('RoomsPage');
  const [values, setValues] = useState({
    roomTypeId: props.defaultTypeId ?? props.types.find(type => type.isActive)?.id ?? '',
    prefix: '',
    from: '',
    to: '',
    floor: '',
    features: '',
  });
  const form = useActionForm(
    BulkAddRoomsInput,
    input => props.onSubmit(input),
    result => props.onSaved((result.data as { count: number }).count),
  );
  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setValues(current => ({ ...current, [key]: event.target.value }));
  const err = form.fieldErrors;

  const input = { ...values, from: toInt(values.from), to: toInt(values.to), features: splitFeatures(values.features) };
  // The preview needs only the range, so it shows before a type is picked
  const range = BulkRoomRange.safeParse({ prefix: values.prefix, from: input.from, to: input.to });
  const numbers = range.success ? bulkRoomNumbers(range.data) : [];

  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit(input);
      }}
    >
      <div className="flex-1 space-y-5 overflow-y-auto px-5 pb-5">
        <Field id="bulk-type" label={t('field_type')} error={err.roomTypeId}>
          <select id="bulk-type" className={selectClass} value={values.roomTypeId} onChange={set('roomTypeId')} {...describedBy('bulk-type', err.roomTypeId)}>
            <TypeOptions types={props.types} />
          </select>
        </Field>

        <fieldset>
          <legend className="mb-3 text-sm font-medium">{t('bulk_range')}</legend>
          <div className="grid grid-cols-[5rem_1fr_1fr] gap-3">
            <Field id="bulk-prefix" label={t('field_prefix')} error={err.prefix}>
              <Input id="bulk-prefix" className="num uppercase" maxLength={4} value={values.prefix} onChange={set('prefix')} {...describedBy('bulk-prefix', err.prefix)} />
            </Field>
            <Field id="bulk-from" label={t('field_from')} error={err.from}>
              <Input id="bulk-from" className="num" inputMode="numeric" autoFocus autoComplete="off" value={values.from} onChange={set('from')} {...describedBy('bulk-from', err.from)} />
            </Field>
            <Field id="bulk-to" label={t('field_to')} error={err.to}>
              <Input id="bulk-to" className="num" inputMode="numeric" autoComplete="off" value={values.to} onChange={set('to')} {...describedBy('bulk-to', err.to)} />
            </Field>
          </div>
          <p aria-live="polite" className="mt-3 min-h-5 text-sm">
            {numbers.length > 0
              ? (
                  <>
                    {t('bulk_preview', { count: numbers.length })}
                    {' '}
                    <span className="num">{numbers.length === 1 ? numbers[0] : `${numbers[0]}–${numbers.at(-1)}`}</span>
                  </>
                )
              : <span className="text-muted-foreground">{t('bulk_hint')}</span>}
          </p>
        </fieldset>

        <Field id="bulk-floor" label={t('field_floor')} error={err.floor}>
          <Input id="bulk-floor" className="w-28 num" maxLength={10} value={values.floor} onChange={set('floor')} {...describedBy('bulk-floor', err.floor)} />
        </Field>
        <Field id="bulk-features" label={t('field_features')} hint={t('features_hint')} error={err.features}>
          <Input id="bulk-features" value={values.features} onChange={set('features')} {...describedBy('bulk-features', err.features, true)} />
        </Field>
      </div>

      <div className="flex items-center gap-3 border-t px-5 py-4">
        <Button type="submit" disabled={form.pending}>
          {numbers.length > 0 ? t('bulk_submit_count', { count: numbers.length }) : t('bulk_submit')}
        </Button>
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
      </div>
    </form>
  );
}
