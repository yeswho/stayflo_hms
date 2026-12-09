'use client';

import type { RoomRow, RoomTypeRow } from './types';
import type { ActionResult } from '@/server/action';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CreateRoomInput } from '../model';
import { describedBy, selectClass, splitFeatures } from './formHelpers';
import { useActionForm } from './useActionForm';

/** Options for a room type select: active types, plus the room's current type even if inactive. */
export function TypeOptions(props: { types: RoomTypeRow[]; currentId?: string }) {
  return props.types
    .filter(type => type.isActive || type.id === props.currentId)
    .map(type => <option key={type.id} value={type.id}>{`${type.code} · ${type.name}`}</option>);
}

/** Create (no `initial`) or edit one room. */
export function RoomForm(props: {
  types: RoomTypeRow[];
  initial?: RoomRow;
  defaultTypeId?: string;
  onSubmit: (input: Record<string, unknown>) => Promise<ActionResult<unknown>>;
  onSaved: () => void;
  footer?: React.ReactNode;
}) {
  const t = useTranslations('RoomsPage');
  const [values, setValues] = useState({
    number: props.initial?.number ?? '',
    floor: props.initial?.floor ?? '',
    roomTypeId: props.initial?.roomTypeId ?? props.defaultTypeId ?? props.types.find(type => type.isActive)?.id ?? '',
    features: props.initial?.features.join(', ') ?? '',
  });
  const form = useActionForm(CreateRoomInput, input => props.onSubmit(input), props.onSaved);
  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setValues(current => ({ ...current, [key]: event.target.value }));
  const err = form.fieldErrors;

  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ ...values, features: splitFeatures(values.features) });
      }}
    >
      <div className="flex-1 space-y-5 overflow-y-auto px-5 pb-5">
        <div className="grid grid-cols-2 gap-3">
          <Field id="room-number" label={t('field_number')} error={err.number}>
            <Input id="room-number" className="num uppercase" autoFocus autoComplete="off" maxLength={10} value={values.number} onChange={set('number')} {...describedBy('room-number', err.number)} />
          </Field>
          <Field id="room-floor" label={t('field_floor')} error={err.floor}>
            <Input id="room-floor" className="num" maxLength={10} value={values.floor} onChange={set('floor')} {...describedBy('room-floor', err.floor)} />
          </Field>
        </div>
        <Field id="room-type" label={t('field_type')} error={err.roomTypeId}>
          <select id="room-type" className={selectClass} value={values.roomTypeId} onChange={set('roomTypeId')} {...describedBy('room-type', err.roomTypeId)}>
            <TypeOptions types={props.types} currentId={props.initial?.roomTypeId} />
          </select>
        </Field>
        <Field id="room-features" label={t('field_features')} hint={t('features_hint')} error={err.features}>
          <Input id="room-features" value={values.features} onChange={set('features')} {...describedBy('room-features', err.features, true)} />
        </Field>
      </div>

      <div className="flex items-center gap-3 border-t px-5 py-4">
        <Button type="submit" disabled={form.pending}>{props.initial ? t('save') : t('create_room')}</Button>
        {props.footer}
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
      </div>
    </form>
  );
}
