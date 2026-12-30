'use client';

import type { VenueView } from '../queries';
import type { PropertyRef, VenueActions } from './types';
import { Presentation } from 'lucide-react';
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
import { VENUE_LAYOUTS, VenueInput } from '../model';

const th = 'px-3 py-2 text-xs font-medium text-muted-foreground';
const td = 'px-3 py-2 align-top';
const wide = 'max-sm:hidden';
const editClass = `
  text-muted-foreground
  hover:text-foreground
  focus-visible:text-foreground
`;
const PRICES = ['halfDay', 'fullDay', 'evening'] as const;

/**
 * Settings → Venues (Unit 14.2, FR-27.1): the property's halls and meeting rooms, their seats per layout and
 * default hire prices. Edited in the side sheet with `inventory.manage`; deactivated, never deleted.
 */
export function VenuesManager(props: { property: PropertyRef; venues: VenueView[]; currency: string; actions: VenueActions | null }) {
  const t = useTranslations('Venues');
  const tForms = useTranslations('Forms');
  const router = useRouter();
  const [panel, setPanel] = useState<{ venue: VenueView | null } | null>(null);
  const [notice, setNotice] = useState('');
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [toggling, startToggle] = useTransition();
  const done = (message: string) => {
    setPanel(null);
    setNotice(message);
    router.refresh();
  };
  const toggle = (venue: VenueView) => {
    setToggleError(null);
    startToggle(async () => {
      const result = await props.actions!.setActive({ ...props.property, idempotencyKey: crypto.randomUUID(), input: { id: venue.id, active: !venue.isActive } });
      if (result.ok) {
        done(t(venue.isActive ? 'notice_deactivated' : 'notice_reactivated', { name: venue.name }));
      } else {
        setToggleError(tForms('error_generic'));
      }
    });
  };

  return (
    <div>
      <p role="status" className={notice ? 'mb-6 text-sm' : 'sr-only'}>{notice}</p>
      <section aria-labelledby="venues-heading" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="venues-heading" className="text-base font-semibold">{t('list_title')}</h2>
          {props.actions && <Button size="sm" onClick={() => setPanel({ venue: null })}>{t('add')}</Button>}
        </div>
        {props.venues.length === 0
          ? <EmptyState icon={Presentation} title={t('empty_title')} description={props.actions ? t('empty_body') : t('empty_read_only')} />
          : (
              <div className="overflow-x-auto rounded-md border bg-card">
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">{t('list_title')}</caption>
                  <thead className="border-b bg-muted/40">
                    <tr>
                      <th scope="col" className={cn(th, 'w-1/4')}>{t('column_name')}</th>
                      <th scope="col" className={th}>{t('column_seats')}</th>
                      {PRICES.map(key => (
                        <th
                          key={key}
                          scope="col"
                          className={cn(th, wide, `text-right whitespace-nowrap`)}
                        >
                          {t(`price_${key}`)}
                        </th>
                      ))}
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
                    {props.venues.map(venue => (
                      <tr
                        key={venue.id}
                        className={cn(`
                          border-b
                          last:border-0
                        `, !venue.isActive && `text-muted-foreground`)}
                      >
                        <th scope="row" className={cn(td, 'font-normal')}>
                          <span className="flex flex-wrap items-center gap-2">
                            {venue.name}
                            {!venue.isActive && (
                              <Badge
                                variant="outline"
                                className="font-normal text-muted-foreground"
                              >
                                {t('inactive')}
                              </Badge>
                            )}
                          </span>
                          {venue.nameNe && (
                            <span
                              lang="ne"
                              className="block text-xs text-muted-foreground"
                            >
                              {venue.nameNe}
                            </span>
                          )}
                        </th>
                        <td className={td}>
                          <ul className="flex flex-wrap gap-x-3 gap-y-0.5">
                            {VENUE_LAYOUTS.filter(layout => venue.capacities[layout]).map(layout => (
                              <li key={layout} className="whitespace-nowrap">
                                <span className="text-muted-foreground">{t(`layout_${layout}`)}</span>
                                {' '}
                                <span className="num">{venue.capacities[layout]}</span>
                              </li>
                            ))}
                          </ul>
                        </td>
                        {PRICES.map(key => (
                          <td key={key} className={cn(td, wide, 'text-right num')}>
                            {venue[key] ?? (
                              <span className="text-muted-foreground">
                                –
                              </span>
                            )}
                          </td>
                        ))}
                        {props.actions && (
                          <td className={cn(td, 'text-right')}>
                            <Button size="sm" variant="ghost" className={editClass} onClick={() => setPanel({ venue })} aria-label={t('edit_named', { name: venue.name })}>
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
      </section>

      {props.actions && (
        <Sheet open={panel !== null} onOpenChange={isOpen => !isOpen && setPanel(null)}>
          <SheetContent className="
            w-full gap-0
            sm:max-w-md
          "
          >
            <SheetHeader className="px-5 pt-5 pb-4">
              <SheetTitle>{panel?.venue ? t('edit_title', { name: panel.venue.name }) : t('new_title')}</SheetTitle>
              <SheetDescription>{t('sheet_description')}</SheetDescription>
            </SheetHeader>
            {toggleError && (
              <p
                role="alert"
                className="mx-5 mb-4 text-sm text-destructive"
              >
                {toggleError}
              </p>
            )}
            {panel && (
              <VenueForm
                key={panel.venue?.id ?? 'new'}
                initial={panel.venue}
                currency={props.currency}
                onSubmit={input => panel.venue
                  ? props.actions!.update({ ...props.property, idempotencyKey: crypto.randomUUID(), input: { ...input, id: panel.venue.id } })
                  : props.actions!.create({ ...props.property, idempotencyKey: crypto.randomUUID(), input })}
                onSaved={() => done(t(panel.venue ? 'notice_saved' : 'notice_created'))}
                footer={panel.venue && (
                  <Button type="button" variant="outline" className="ml-auto" pending={toggling} onClick={() => toggle(panel.venue!)}>
                    {panel.venue.isActive ? t('deactivate') : t('reactivate')}
                  </Button>
                )}
              />
            )}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}

function VenueForm(props: {
  initial: VenueView | null;
  currency: string;
  onSubmit: (input: Record<string, unknown>) => ReturnType<VenueActions['create']>;
  onSaved: () => void;
  footer?: React.ReactNode;
}) {
  const t = useTranslations('Venues');
  const [values, setValues] = useState({
    name: props.initial?.name ?? '',
    nameNe: props.initial?.nameNe ?? '',
    halfDay: props.initial?.halfDay ?? '',
    fullDay: props.initial?.fullDay ?? '',
    evening: props.initial?.evening ?? '',
    sort: String(props.initial?.sort ?? 0),
  });
  const [seats, setSeats] = useState<Record<string, string>>(Object.fromEntries(VENUE_LAYOUTS.map(layout => [layout, String(props.initial?.capacities[layout] ?? '')])));
  const form = useActionForm(VenueInput, input => props.onSubmit(input), props.onSaved, {
    explain: (field, reason) => {
      if (field === 'name') {
        return t(reason === 'taken' ? 'error_name_taken' : 'error_name');
      }
      if (field === 'capacities' || field.startsWith('capacities.')) {
        return t('error_seats');
      }
      if ((PRICES as readonly string[]).includes(field)) {
        return t('error_price');
      }
      return undefined;
    },
  });
  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement>) => setValues(current => ({ ...current, [key]: event.target.value }));
  const err = form.fieldErrors;
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const capacities = Object.fromEntries(Object.entries(seats).filter(([, v]) => v.trim() !== '').map(([layout, v]) => [layout, Number(v)]));
    form.submit({ ...values, capacities, sort: values.sort === '' ? Number.NaN : Number(values.sort) });
  };
  const seatsError = err.capacities ?? Object.entries(err).find(([field]) => field.startsWith('capacities.'))?.[1];

  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-5 overflow-y-auto px-5 pb-5">
        <div className="grid grid-cols-2 gap-3">
          <Field id="v-name" label={t('field_name')} error={err.name}>
            <Input id="v-name" autoFocus maxLength={60} value={values.name} onChange={set('name')} {...describedBy('v-name', err.name)} />
          </Field>
          <Field id="v-name-ne" label={t('field_name_ne')} error={err.nameNe}>
            <Input id="v-name-ne" lang="ne" maxLength={60} value={values.nameNe} onChange={set('nameNe')} {...describedBy('v-name-ne', err.nameNe)} />
          </Field>
        </div>

        <fieldset className="space-y-3" aria-describedby={seatsError ? 'v-seats-error' : 'v-seats-hint'}>
          <legend className="mb-1 text-sm font-medium">{t('seats')}</legend>
          <p id="v-seats-hint" className="text-xs text-muted-foreground">{t('seats_hint')}</p>
          <div className="grid grid-cols-3 gap-3">
            {VENUE_LAYOUTS.map(layout => (
              <Field key={layout} id={`v-seats-${layout}`} label={t(`layout_${layout}`)}>
                <Input
                  id={`v-seats-${layout}`}
                  className="num"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={10000}
                  value={seats[layout]}
                  onChange={event => setSeats(current => ({ ...current, [layout]: event.target.value }))}
                />
              </Field>
            ))}
          </div>
          {seatsError && (
            <p
              id="v-seats-error"
              className="text-xs text-destructive"
            >
              {seatsError}
            </p>
          )}
        </fieldset>

        <fieldset className="space-y-3" aria-describedby="v-prices-hint">
          <legend className="mb-1 text-sm font-medium">{t('prices', { currency: props.currency })}</legend>
          <p id="v-prices-hint" className="text-xs text-muted-foreground">{t('prices_hint')}</p>
          <div className="grid grid-cols-3 gap-3">
            {PRICES.map(key => (
              <Field key={key} id={`v-${key}`} label={t(`price_${key}`)} error={err[key]}>
                <Input id={`v-${key}`} className="text-right num" inputMode="decimal" value={values[key]} onChange={set(key)} {...describedBy(`v-${key}`, err[key])} />
              </Field>
            ))}
          </div>
        </fieldset>

        <Field id="v-sort" label={t('field_sort')} hint={t('sort_hint')} error={err.sort}>
          <Input id="v-sort" className="w-28 num" type="number" inputMode="numeric" min={0} value={values.sort} onChange={set('sort')} {...describedBy('v-sort', err.sort, true)} />
        </Field>
      </div>
      <div className="flex items-center gap-3 border-t px-5 py-4">
        <Button type="submit" pending={form.pending}>{props.initial ? t('save') : t('create')}</Button>
        {props.footer}
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
      </div>
    </form>
  );
}
