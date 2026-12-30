'use client';

import type { MenuCategoryView, MenuChargeCodeView, MenuItemView } from './types';
import type { ActionResult } from '@/server/action';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass, textareaClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { toDecimalString } from '@/utils/money';
import { CreateMenuCategoryInput, CreateMenuItemInput } from '../model';

type Submit = (input: Record<string, unknown>) => Promise<ActionResult<unknown>>;

const checkbox = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

/** A whole number as typed, or NaN so the schema reports the field. */
const whole = (value: string) => (/^\d+$/.test(value.trim()) ? Number.parseInt(value, 10) : Number.NaN);

/** The menu page's message for a field, from the server's reason or a client-side Zod failure. */
function useExplain() {
  const t = useTranslations('MenuPage');
  return (field: string, reason: string | undefined) => {
    if (reason === 'taken') {
      return field === 'code' ? t('error_code_taken') : t('error_name_taken');
    }
    if (reason === 'inactive') {
      return field === 'chargeCodeId' ? t('error_charge_code_inactive') : t('error_category_inactive');
    }
    if (reason === 'not_fnb') {
      return t('error_not_fnb');
    }
    if (reason === 'decimals') {
      return t('error_decimals');
    }
    const invalid: Record<string, string> = {
      name: t('invalid_name'),
      nameNe: t('invalid_name'),
      code: t('invalid_code'),
      price: t('invalid_price'),
      avgPrepMinutes: t('invalid_prep'),
      sort: t('invalid_sort'),
      description: t('invalid_description'),
      descriptionNe: t('invalid_description'),
      categoryId: t('invalid_category'),
      chargeCodeId: t('invalid_charge_code'),
    };
    return invalid[field];
  };
}

function Footer(props: { pending: boolean; label: string; message: string | null; extra?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 border-t px-5 py-4">
      <Button type="submit" pending={props.pending}>{props.label}</Button>
      {props.extra}
      {props.message && <p role="alert" className="text-sm text-destructive">{props.message}</p>}
    </div>
  );
}

/** Create (no `initial`) or edit a menu category. */
export function MenuCategoryForm(props: { initial?: MenuCategoryView; onSubmit: Submit; onSaved: () => void; footer?: React.ReactNode }) {
  const t = useTranslations('MenuPage');
  const [values, setValues] = useState({ name: props.initial?.name ?? '', nameNe: props.initial?.nameNe ?? '', kind: props.initial?.kind ?? 'room_service', sort: String(props.initial?.sort ?? 0) });
  const form = useActionForm(CreateMenuCategoryInput, input => props.onSubmit(input), props.onSaved, { explain: useExplain() });
  const err = form.fieldErrors;
  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setValues(v => ({ ...v, [key]: event.target.value }));

  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ ...values, sort: whole(values.sort) });
      }}
    >
      <div className="flex-1 space-y-5 overflow-y-auto px-5 pb-5">
        <Field id="mc-name" label={t('field_name')} error={err.name}>
          <Input id="mc-name" autoFocus maxLength={60} value={values.name} onChange={set('name')} {...describedBy('mc-name', err.name)} />
        </Field>
        <Field id="mc-name-ne" label={t('field_name_ne')} hint={t('name_ne_hint')} error={err.nameNe}>
          <Input id="mc-name-ne" lang="ne" maxLength={60} value={values.nameNe} onChange={set('nameNe')} {...describedBy('mc-name-ne', err.nameNe, true)} />
        </Field>
        <Field id="mc-kind" label={t('field_kind')} hint={t('kind_hint')} error={err.kind}>
          <select id="mc-kind" className={selectClass} value={values.kind} onChange={set('kind')} {...describedBy('mc-kind', err.kind, true)}>
            <option value="room_service">{t('kind_room_service')}</option>
            <option value="catering">{t('kind_catering')}</option>
          </select>
        </Field>
        <Field id="mc-sort" label={t('field_sort')} hint={t('sort_hint')} error={err.sort}>
          <Input id="mc-sort" className="w-28 num" type="number" inputMode="numeric" min={0} value={values.sort} onChange={set('sort')} {...describedBy('mc-sort', err.sort, true)} />
        </Field>
      </div>
      <Footer pending={form.pending} label={props.initial ? t('save') : t('create_category')} message={form.message} extra={props.footer} />
    </form>
  );
}

/** Create (no `initial`) or edit a menu item. The price is typed in the property currency, before taxes. */
export function MenuItemForm(props: {
  initial?: MenuItemView;
  categories: MenuCategoryView[];
  chargeCodes: MenuChargeCodeView[];
  currency: string;
  onSubmit: Submit;
  onSaved: () => void;
  footer?: React.ReactNode;
}) {
  const t = useTranslations('MenuPage');
  const item = props.initial;
  const openCategories = props.categories.filter(c => c.isActive || c.id === item?.categoryId);
  // Only active codes can be chosen; an item keeps showing its current one
  const codes = props.chargeCodes.filter(c => c.isActive || c.id === item?.chargeCodeId);
  const food = codes.find(c => c.code === 'FOOD') ?? codes[0];
  const [values, setValues] = useState(() => ({
    categoryId: item?.categoryId ?? openCategories.find(c => c.isActive)?.id ?? '',
    name: item?.name ?? '',
    nameNe: item?.nameNe ?? '',
    description: item?.description ?? '',
    descriptionNe: item?.descriptionNe ?? '',
    chargeCodeId: item?.chargeCodeId ?? food?.id ?? '',
    price: item ? toDecimalString(BigInt(item.priceMinor), props.currency) : '',
    avgPrepMinutes: String(item?.avgPrepMinutes ?? 15),
    isVeg: item?.isVeg ?? false,
    code: item?.code ?? '',
    sort: String(item?.sort ?? 0),
  }));
  const form = useActionForm(CreateMenuItemInput, input => props.onSubmit(input), props.onSaved, { explain: useExplain() });
  const err = form.fieldErrors;
  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setValues(v => ({ ...v, [key]: event.target.value }));

  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ ...values, avgPrepMinutes: whole(values.avgPrepMinutes), sort: whole(values.sort) });
      }}
    >
      <div className="flex-1 space-y-5 overflow-y-auto px-5 pb-5">
        <Field id="mi-name" label={t('field_name')} error={err.name}>
          <Input id="mi-name" autoFocus maxLength={80} value={values.name} onChange={set('name')} {...describedBy('mi-name', err.name)} />
        </Field>
        <Field id="mi-category" label={t('field_category')} error={err.categoryId}>
          <select id="mi-category" className={selectClass} value={values.categoryId} onChange={set('categoryId')} {...describedBy('mi-category', err.categoryId)}>
            {openCategories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field id="mi-price" label={t('field_price', { currency: props.currency })} error={err.price}>
            <Input id="mi-price" className="num" inputMode="decimal" autoComplete="off" value={values.price} onChange={set('price')} {...describedBy('mi-price', err.price, true)} />
          </Field>
          <Field id="mi-prep" label={t('field_prep')} error={err.avgPrepMinutes}>
            <Input id="mi-prep" className="num" type="number" inputMode="numeric" min={0} max={240} value={values.avgPrepMinutes} onChange={set('avgPrepMinutes')} {...describedBy('mi-prep', err.avgPrepMinutes)} />
          </Field>
        </div>
        {!err.price && (
          <p
            id="mi-price-hint"
            className="-mt-3 text-xs text-muted-foreground"
          >
            {t('price_hint')}
          </p>
        )}
        <Field id="mi-charge" label={t('field_charge_code')} hint={t('charge_code_hint')} error={err.chargeCodeId}>
          <select
            id="mi-charge"
            className={`
              ${selectClass}
              num
            `}
            value={values.chargeCodeId}
            onChange={set('chargeCodeId')}
            {...describedBy('mi-charge', err.chargeCodeId, true)}
          >
            {codes.map(c => <option key={c.id} value={c.id}>{`${c.code} · ${c.name}`}</option>)}
          </select>
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className={checkbox} checked={values.isVeg} onChange={event => setValues(v => ({ ...v, isVeg: event.target.checked }))} />
          {t('field_veg')}
        </label>
        <Field id="mi-description" label={t('field_description')} error={err.description}>
          <textarea id="mi-description" className={textareaClass} maxLength={300} value={values.description} onChange={set('description')} {...describedBy('mi-description', err.description)} />
        </Field>
        <fieldset className="space-y-3">
          <legend className="mb-3 text-sm font-medium">{t('nepali_title')}</legend>
          <Field id="mi-name-ne" label={t('field_name_ne')} error={err.nameNe}>
            <Input id="mi-name-ne" lang="ne" maxLength={80} value={values.nameNe} onChange={set('nameNe')} {...describedBy('mi-name-ne', err.nameNe)} />
          </Field>
          <Field id="mi-description-ne" label={t('field_description_ne')} error={err.descriptionNe}>
            <textarea id="mi-description-ne" lang="ne" className={textareaClass} maxLength={300} value={values.descriptionNe} onChange={set('descriptionNe')} {...describedBy('mi-description-ne', err.descriptionNe)} />
          </Field>
          <p className="text-xs text-muted-foreground">{t('name_ne_hint')}</p>
        </fieldset>
        <div className="grid grid-cols-2 gap-3">
          <Field id="mi-code" label={t('field_code')} hint={t('code_hint')} error={err.code}>
            <Input id="mi-code" className="num uppercase" autoComplete="off" maxLength={12} value={values.code} onChange={set('code')} {...describedBy('mi-code', err.code, true)} />
          </Field>
          <Field id="mi-sort" label={t('field_sort')} error={err.sort}>
            <Input id="mi-sort" className="num" type="number" inputMode="numeric" min={0} value={values.sort} onChange={set('sort')} {...describedBy('mi-sort', err.sort)} />
          </Field>
        </div>
      </div>
      <Footer pending={form.pending} label={item ? t('save') : t('create_item')} message={form.message} extra={props.footer} />
    </form>
  );
}
