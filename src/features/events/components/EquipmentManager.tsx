'use client';

import type { EquipmentItemView } from '../queries';
import type { PropertyAction, PropertyRef } from './types';
import { Boxes } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { Field } from '@/components/form/Field';
import { describedBy } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { EquipmentItemInput } from '../model';

export type EquipmentActions = { create: PropertyAction; update: PropertyAction; setActive: PropertyAction };
type Row = EquipmentItemView & { upcoming: number };

const th = 'h-9 px-3 text-xs font-medium text-muted-foreground';
const td = 'h-12 px-3 py-2 align-middle';

/**
 * Settings → Venues → Shared equipment (Unit 15.6, FR-28.6): what the hotel owns that moves between venues
 * (projectors, microphones, chairs, round tables…) and how many, with how many upcoming sessions book each.
 * Event sessions book these by quantity; a venue's own fixed equipment stays on the venue.
 */
export function EquipmentManager(props: { property: PropertyRef; items: Row[]; actions: EquipmentActions | null }) {
  const t = useTranslations('Venues');
  const tForms = useTranslations('Forms');
  const router = useRouter();
  const [editing, setEditing] = useState<Row | 'new' | null>(null);
  const [notice, setNotice] = useState('');
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [toggling, startToggle] = useTransition();
  const done = (message: string) => {
    setEditing(null);
    setNotice(message);
    router.refresh();
  };
  const toggle = (item: Row) => {
    setToggleError(null);
    startToggle(async () => {
      const result = await props.actions!.setActive({ ...props.property, idempotencyKey: crypto.randomUUID(), input: { id: item.id, active: !item.isActive } });
      if (result.ok) {
        done(t(item.isActive ? 'equipment_notice_off' : 'equipment_notice_on', { name: item.name }));
      } else {
        setToggleError(tForms('error_generic'));
      }
    });
  };
  const current = editing === 'new' ? null : editing;

  return (
    <section aria-labelledby="equipment-heading" className="mt-12 space-y-3">
      <p role="status" className={notice ? 'text-sm' : 'sr-only'}>{notice}</p>
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="equipment-heading" className="text-base font-semibold">
            {t('equipment_title')}
            {props.items.length > 0 && (
              <span className="ml-2 num font-normal text-muted-foreground">
                {props.items.length}
              </span>
            )}
          </h2>
          <p className="text-sm text-muted-foreground">{t('equipment_description')}</p>
        </div>
        {props.actions && <Button size="sm" variant="outline" onClick={() => setEditing('new')}>{t('equipment_add')}</Button>}
      </div>
      {props.items.length === 0
        ? <EmptyState icon={Boxes} title={t('equipment_empty_title')} description={props.actions ? t('equipment_empty_body') : t('equipment_empty_read_only')} />
        : (
            <div className="overflow-x-auto rounded-md border bg-card">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">{t('equipment_title')}</caption>
                <thead className="border-b bg-muted/40">
                  <tr>
                    <th scope="col" className={th}>{t('equipment_column_item')}</th>
                    <th scope="col" className={cn(th, 'text-right')}>{t('equipment_column_owned')}</th>
                    <th
                      scope="col"
                      className={cn(th, `
                        text-right
                        max-sm:hidden
                      `)}
                    >
                      {t('equipment_column_upcoming')}
                    </th>
                    {props.actions && (
                      <th scope="col" className={th}>
                        <span className="sr-only">
                          {t('column_actions')}
                        </span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {props.items.map(item => (
                    <tr
                      key={item.id}
                      className={cn(`
                        border-b
                        last:border-0
                      `, !item.isActive && `text-muted-foreground`)}
                    >
                      <th scope="row" className={cn(td, 'font-normal')}>
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-medium">{item.name}</span>
                          {item.nameNe && (
                            <span
                              lang="ne"
                              className="text-xs text-muted-foreground"
                            >
                              {item.nameNe}
                            </span>
                          )}
                          {!item.isActive && (
                            <Badge
                              variant="outline"
                              className="font-normal text-muted-foreground"
                            >
                              {t('inactive')}
                            </Badge>
                          )}
                        </span>
                      </th>
                      <td className={cn(td, 'text-right num')}>{item.quantity}</td>
                      <td className={cn(td, `
                        text-right num
                        max-sm:hidden
                      `)}
                      >
                        {item.upcoming > 0
                          ? item.upcoming
                          : (
                              <span className="text-muted-foreground">
                                –
                              </span>
                            )}
                      </td>
                      {props.actions && (
                        <td className={cn(td, 'text-right')}>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="
                              text-muted-foreground
                              hover:text-foreground
                            "
                            onClick={() => setEditing(item)}
                            aria-label={t('edit_named', { name: item.name })}
                          >
                            {t('edit')}
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

      <Sheet open={editing !== null} onOpenChange={isOpen => !isOpen && setEditing(null)}>
        <SheetContent className="
          w-full gap-0
          sm:max-w-md
        "
        >
          <SheetHeader className="px-5 pt-5 pb-4">
            <SheetTitle>{current ? t('edit_title', { name: current.name }) : t('equipment_new_title')}</SheetTitle>
            <SheetDescription>{t('equipment_sheet_description')}</SheetDescription>
          </SheetHeader>
          {toggleError && (
            <p
              role="alert"
              className="mx-5 mb-4 text-sm text-destructive"
            >
              {toggleError}
            </p>
          )}
          {editing !== null && props.actions && (
            <EquipmentForm
              key={current?.id ?? 'new'}
              initial={current}
              onSubmit={input => current
                ? props.actions!.update({ ...props.property, idempotencyKey: crypto.randomUUID(), input: { ...input, id: current.id } })
                : props.actions!.create({ ...props.property, idempotencyKey: crypto.randomUUID(), input })}
              onSaved={() => done(t(current ? 'equipment_notice_saved' : 'equipment_notice_created'))}
              footer={current && (
                <Button type="button" variant="outline" className="ml-auto" pending={toggling} onClick={() => toggle(current)}>
                  {current.isActive ? t('deactivate') : t('reactivate')}
                </Button>
              )}
            />
          )}
        </SheetContent>
      </Sheet>
    </section>
  );
}

function EquipmentForm(props: {
  initial: Row | null;
  onSubmit: (input: Record<string, unknown>) => ReturnType<PropertyAction>;
  onSaved: () => void;
  footer?: React.ReactNode;
}) {
  const t = useTranslations('Venues');
  const [values, setValues] = useState({ name: props.initial?.name ?? '', nameNe: props.initial?.nameNe ?? '', quantity: String(props.initial?.quantity ?? '') });
  const form = useActionForm(EquipmentItemInput, input => props.onSubmit(input), props.onSaved, {
    explain: (field, reason) => {
      if (field === 'name') {
        return t(reason === 'taken' ? 'equipment_error_taken' : 'equipment_error_name');
      }
      if (field === 'nameNe') {
        return t('equipment_error_name');
      }
      return field === 'quantity' ? t('equipment_error_quantity') : undefined;
    },
  });
  const err = form.fieldErrors;
  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement>) => setValues(current => ({ ...current, [key]: event.target.value }));
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    form.submit({ name: values.name, nameNe: values.nameNe, quantity: values.quantity.trim() === '' ? Number.NaN : Number(values.quantity) });
  };
  const shortNow = props.initial && props.initial.upcoming > 0 && Number(values.quantity) < props.initial.quantity;

  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-5 overflow-y-auto px-5 pb-6">
        <Field id="eq-name" label={t('equipment_field_name')} hint={t('equipment_name_hint')} error={err.name} required>
          <Input id="eq-name" value={values.name} onChange={set('name')} aria-required="true" {...describedBy('eq-name', err.name, true)} />
        </Field>
        <Field id="eq-name-ne" label={t('field_name_ne')} error={err.nameNe}>
          <Input id="eq-name-ne" lang="ne" value={values.nameNe} onChange={set('nameNe')} {...describedBy('eq-name-ne', err.nameNe)} />
        </Field>
        <Field id="eq-quantity" label={t('equipment_field_quantity')} hint={shortNow ? t('equipment_fewer_hint') : t('equipment_quantity_hint')} error={err.quantity} required>
          <Input id="eq-quantity" className="w-28 text-right num" type="number" inputMode="numeric" min={1} max={9999} value={values.quantity} onChange={set('quantity')} aria-required="true" {...describedBy('eq-quantity', err.quantity, true)} />
        </Field>
      </div>
      <div className="flex items-center gap-3 border-t px-5 py-4">
        <Button type="submit" pending={form.pending}>{props.initial ? t('equipment_save') : t('equipment_create')}</Button>
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        {props.footer}
      </div>
    </form>
  );
}
