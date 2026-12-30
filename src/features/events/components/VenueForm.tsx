'use client';

import type { EquipmentPreset, VenueCategory, VenueLayout } from '../model';
import type { VenueSetupView } from '../queries';
import type { PropertyAction } from './types';
import { Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { describedBy } from '@/components/form/fieldProps';
import { CONTROL, withUnit } from '@/components/form/settingRowProps';
import { GroupHeading, RowControl, RowGroup, SettingRow } from '@/components/form/SettingRows';
import { useActionForm } from '@/components/form/useActionForm';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/utils/Helpers';
import { CATEGORY_SETUP, EQUIPMENT_PRESETS, MAX_VENUE_EQUIPMENT, SLOT_TIMES, VENUE_CATEGORIES, VENUE_LAYOUTS, VenueInput } from '../model';
import { CATEGORY_ICON, rank, useItemName } from './venueParts';

const PRICES = ['halfDay', 'fullDay', 'evening'] as const;
const SLOT_OF = { halfDay: 'half_day', fullDay: 'full_day', evening: 'evening' } as const;
const check = `
  size-4 shrink-0 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;
const number = 'w-28 text-right num';

type Item = { key: string; id: string | null; preset: EquipmentPreset | null; name: string | null; quantity: string };

/**
 * A venue's side sheet form (FR-27.1). What kind of venue it is comes first: the kind decides which layouts
 * the form asks about and which equipment it suggests (a meeting room: projector, screen, conference table…).
 * Every layout and item stays one click away, and anything not suggested is typed in.
 */
export function VenueForm(props: {
  initial: VenueSetupView | null;
  currency: string;
  onSubmit: (input: Record<string, unknown>) => ReturnType<PropertyAction>;
  onSaved: () => void;
  footer?: React.ReactNode;
}) {
  const t = useTranslations('Venues');
  const itemName = useItemName();
  const initial = props.initial;
  const [category, setCategory] = useState<VenueCategory | null>(initial?.category ?? null);
  const [choosing, setChoosing] = useState(initial === null);
  const [values, setValues] = useState({
    name: initial?.name ?? '',
    nameNe: initial?.nameNe ?? '',
    halfDay: initial?.halfDay ?? '',
    fullDay: initial?.fullDay ?? '',
    evening: initial?.evening ?? '',
    sort: String(initial?.sort ?? 0),
  });
  const [seats, setSeats] = useState<Record<VenueLayout, string>>(() => Object.fromEntries(VENUE_LAYOUTS.map(layout => [layout, String(initial?.capacities[layout] ?? '')])) as Record<VenueLayout, string>);
  const [allLayouts, setAllLayouts] = useState(false);
  const [allItems, setAllItems] = useState(false);
  const [items, setItems] = useState<Item[]>(() => (initial?.equipment ?? []).map(item => ({ key: item.id, id: item.id, preset: item.preset, name: item.name, quantity: String(item.quantity) })));
  const [typed, setTyped] = useState('');
  const [typedError, setTypedError] = useState<string | null>(null);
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
      if (field === 'equipment' || field.startsWith('equipment.')) {
        return t(reason === 'changed' ? 'error_equipment_changed' : 'error_equipment');
      }
      return undefined;
    },
  });
  const err = form.fieldErrors;
  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement>) => setValues(current => ({ ...current, [key]: event.target.value }));
  const faultsOn = (id: string | null) => (id ? initial?.faults.filter(f => f.equipmentId === id).length ?? 0 : 0);

  const choose = (next: VenueCategory) => {
    setCategory(next);
    setChoosing(false);
  };

  // The layouts asked about: the kind's, then any already filled in, then (on request) the rest
  const suggestedLayouts = category ? CATEGORY_SETUP[category].layouts : [];
  const showAllLayouts = allLayouts || suggestedLayouts.length === 0;
  const layouts = VENUE_LAYOUTS.filter(layout => showAllLayouts || suggestedLayouts.includes(layout) || seats[layout] !== '');
  const ordered = [...layouts].sort((a, b) => rank(suggestedLayouts, a) - rank(suggestedLayouts, b));
  const hiddenLayouts = VENUE_LAYOUTS.length - layouts.length;

  // The items offered: the kind's suggestions, those the venue has, and (on request) every suggestion
  const suggested = category ? CATEGORY_SETUP[category].equipment : [];
  const presets = EQUIPMENT_PRESETS.filter(preset => allItems || suggested.includes(preset) || items.some(item => item.preset === preset));
  const offered = [...presets].sort((a, b) => rank(suggested, a) - rank(suggested, b));
  const hiddenItems = EQUIPMENT_PRESETS.length - presets.length;
  const typedItems = items.filter(item => item.preset === null);
  const full = items.length >= MAX_VENUE_EQUIPMENT;

  const toggle = (preset: EquipmentPreset, on: boolean) => setItems(current => (on
    ? [...current, { key: preset, id: null, preset, name: null, quantity: '1' }]
    : current.filter(item => item.preset !== preset)));
  const quantity = (key: string, value: string) => setItems(current => current.map(item => (item.key === key ? { ...item, quantity: value } : item)));
  const addTyped = () => {
    const name = typed.trim();
    if (name.length < 2) {
      setTypedError(t('error_item_name'));
      return;
    }
    const lower = name.toLowerCase();
    if (items.some(item => (item.name ?? itemName(item)).toLowerCase() === lower)) {
      setTypedError(t('error_item_twice', { name }));
      return;
    }
    setItems(current => [...current, { key: crypto.randomUUID(), id: null, preset: null, name, quantity: '1' }]);
    setTyped('');
    setTypedError(null);
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const capacities = Object.fromEntries(Object.entries(seats).filter(([, v]) => v.trim() !== '').map(([layout, v]) => [layout, Number(v)]));
    form.submit({
      ...values,
      category,
      capacities,
      sort: values.sort === '' ? Number.NaN : Number(values.sort),
      equipment: items.map(item => ({ id: item.id, preset: item.preset, name: item.name, quantity: item.quantity.trim() === '' ? Number.NaN : Number(item.quantity) })),
    });
  };
  const seatsError = err.capacities ?? Object.entries(err).find(([field]) => field.startsWith('capacities.'))?.[1];
  const itemsError = err.equipment ?? Object.entries(err).find(([field]) => field.startsWith('equipment.'))?.[1];

  if (category === null || choosing) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="flex-1 overflow-y-auto px-5 pb-5">
          <CategoryPicker current={category} onChoose={choose} />
        </div>
        {category !== null && (
          <div className="border-t px-5 py-4">
            <Button type="button" variant="outline" onClick={() => setChoosing(false)}>{t('category_keep')}</Button>
          </div>
        )}
      </div>
    );
  }

  const Icon = CATEGORY_ICON[category];
  return (
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-7 overflow-y-auto px-5 pb-6">
        <RowGroup>
          <SettingRow
            lead={(
              <Icon
                aria-hidden="true"
                className="size-4 text-muted-foreground"
              />
            )}
            label={<span className="font-medium">{t(`category_${category}`)}</span>}
            hint={t(`category_${category}_hint`)}
          >
            <Button type="button" size="sm" variant="ghost" onClick={() => setChoosing(true)} aria-label={t('category_change_named', { category: t(`category_${category}`) })}>
              {t('category_change')}
            </Button>
          </SettingRow>
        </RowGroup>

        <section aria-labelledby="v-details">
          <GroupHeading id="v-details" title={t('details')} />
          <RowGroup>
            <SettingRow id="v-name" label={t('field_name')} error={err.name}>
              <Input id="v-name" autoFocus className={CONTROL} maxLength={60} value={values.name} onChange={set('name')} {...describedBy('v-name', err.name)} />
            </SettingRow>
            <SettingRow id="v-name-ne" label={t('field_name_ne')} hint={t('optional')} error={err.nameNe}>
              <Input id="v-name-ne" lang="ne" className={CONTROL} maxLength={60} value={values.nameNe} onChange={set('nameNe')} {...describedBy('v-name-ne', err.nameNe, true)} />
            </SettingRow>
          </RowGroup>
        </section>

        <section aria-labelledby="v-seats" aria-describedby={seatsError ? 'v-seats-error' : undefined}>
          <GroupHeading id="v-seats" title={t('seats')} description={t('seats_hint')} />
          <RowGroup>
            {ordered.map(layout => (
              <SettingRow key={layout} id={`v-seats-${layout}`} label={t(`layout_${layout}`)} hint={t(`layout_${layout}_hint`)}>
                <RowControl id={`v-seats-${layout}`} unit={t('unit_seats')}>
                  <Input
                    id={`v-seats-${layout}`}
                    {...withUnit(`v-seats-${layout}`)}
                    className={number}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={10000}
                    value={seats[layout]}
                    onChange={event => setSeats(current => ({ ...current, [layout]: event.target.value }))}
                  />
                </RowControl>
              </SettingRow>
            ))}
            {hiddenLayouts > 0 && (
              <MoreRow onClick={() => setAllLayouts(true)}>{t('more_layouts', { count: hiddenLayouts })}</MoreRow>
            )}
          </RowGroup>
          {seatsError && (
            <p
              id="v-seats-error"
              role="alert"
              className="mt-2 text-xs text-destructive"
            >
              {seatsError}
            </p>
          )}
        </section>

        <section aria-labelledby="v-equipment" aria-describedby={itemsError ? 'v-equipment-error' : undefined}>
          <GroupHeading id="v-equipment" title={t('equipment')} description={t('equipment_hint')} />
          <RowGroup>
            {offered.map((preset) => {
              const item = items.find(i => i.preset === preset);
              const id = `v-item-${preset}`;
              return (
                <SettingRow
                  key={preset}
                  id={id}
                  className="min-h-10 py-1.5"
                  label={t(`equip_${preset}`)}
                  lead={<input id={id} type="checkbox" className={check} checked={item !== undefined} disabled={!item && full} onChange={e => toggle(preset, e.target.checked)} />}
                >
                  <Faults count={faultsOn(item?.id ?? null)} />
                  {item && <Quantity id={`${id}-qty`} name={t(`equip_${preset}`)} value={item.quantity} onChange={v => quantity(item.key, v)} />}
                  {/* The remove button's place on a typed item, so the quantities line up */}
                  <span aria-hidden="true" className="size-8 shrink-0" />
                </SettingRow>
              );
            })}
            {typedItems.map(item => (
              <SettingRow
                key={item.key}
                className="min-h-10 py-1.5"
                label={item.name}
                lead={<span aria-hidden="true" className="size-4 shrink-0" />}
              >
                <Faults count={faultsOn(item.id)} />
                <Quantity id={`v-item-${item.key}-qty`} name={item.name ?? ''} value={item.quantity} onChange={v => quantity(item.key, v)} />
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-8 text-muted-foreground"
                  aria-label={t('item_remove', { name: item.name ?? '' })}
                  onClick={() => setItems(current => current.filter(i => i.key !== item.key))}
                >
                  <X aria-hidden="true" />
                </Button>
              </SettingRow>
            ))}
            {hiddenItems > 0 && (
              <MoreRow onClick={() => setAllItems(true)}>{t('more_items', { count: hiddenItems })}</MoreRow>
            )}
            <div className="px-3 py-2.5">
              <Label htmlFor="v-item-new" className="sr-only">{t('item_new')}</Label>
              <div className="flex items-center gap-2">
                <Input
                  id="v-item-new"
                  className="flex-1"
                  placeholder={t('item_new_placeholder')}
                  maxLength={60}
                  disabled={full}
                  value={typed}
                  onChange={(event) => {
                    setTyped(event.target.value);
                    setTypedError(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addTyped();
                    }
                  }}
                  {...describedBy('v-item-new', typedError ?? undefined)}
                />
                <Button type="button" variant="outline" disabled={full} onClick={addTyped}>
                  <Plus aria-hidden="true" />
                  {t('item_add')}
                </Button>
              </div>
              {typedError && (
                <p
                  id="v-item-new-error"
                  className="mt-1.5 text-xs text-destructive"
                >
                  {typedError}
                </p>
              )}
              {full && <p className="mt-1.5 text-xs text-muted-foreground">{t('items_full', { max: MAX_VENUE_EQUIPMENT })}</p>}
            </div>
          </RowGroup>
          {itemsError && (
            <p
              id="v-equipment-error"
              role="alert"
              className="mt-2 text-xs text-destructive"
            >
              {itemsError}
            </p>
          )}
        </section>

        <section aria-labelledby="v-prices">
          <GroupHeading id="v-prices" title={t('prices_title')} description={t('prices_hint')} />
          <RowGroup>
            {PRICES.map(key => (
              <SettingRow
                key={key}
                id={`v-${key}`}
                label={t(`price_${key}`)}
                hint={(
                  <span className="num">
                    {`${SLOT_TIMES[SLOT_OF[key]].start}–${SLOT_TIMES[SLOT_OF[key]].end}`}
                  </span>
                )}
                error={err[key]}
              >
                <RowControl id={`v-${key}`} unit={props.currency}>
                  <Input id={`v-${key}`} {...withUnit(`v-${key}`)} className={number} inputMode="decimal" placeholder="–" value={values[key]} onChange={set(key)} {...describedBy(`v-${key}`, err[key], true)} />
                </RowControl>
              </SettingRow>
            ))}
          </RowGroup>
        </section>

        <section aria-labelledby="v-order">
          <GroupHeading id="v-order" title={t('order_title')} />
          <RowGroup>
            <SettingRow id="v-sort" label={t('field_sort')} hint={t('sort_hint')} error={err.sort}>
              <RowControl unit="">
                <Input id="v-sort" className={number} type="number" inputMode="numeric" min={0} max={999} value={values.sort} onChange={set('sort')} {...describedBy('v-sort', err.sort, true)} />
              </RowControl>
            </SettingRow>
          </RowGroup>
        </section>
      </div>
      <div className="flex items-center gap-3 border-t px-5 py-4">
        <Button type="submit" pending={form.pending}>{initial ? t('save') : t('create')}</Button>
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        {props.footer}
      </div>
    </form>
  );
}

/** The first step of a new venue: what kind of space it is. Each kind is a button, so arrows don't commit. */
function CategoryPicker(props: { current: VenueCategory | null; onChoose: (category: VenueCategory) => void }) {
  const t = useTranslations('Venues');
  return (
    <section aria-labelledby="v-kind">
      <GroupHeading id="v-kind" title={t('category_question')} description={t('category_question_hint')} />
      <RowGroup>
        {VENUE_CATEGORIES.map((category, i) => {
          const Icon = CATEGORY_ICON[category];
          return (
            <button
              key={category}
              type="button"
              // The first kind takes focus when the sheet opens
              autoFocus={props.current === null ? i === 0 : props.current === category}
              aria-pressed={props.current === category}
              onClick={() => props.onChoose(category)}
              className={cn(`
                flex w-full items-center gap-3 p-3 text-left transition-colors
                duration-150
                first:rounded-t-md
                last:rounded-b-md
                hover:bg-muted/60
                focus-visible:relative focus-visible:z-10
                focus-visible:outline-2 focus-visible:outline-ring
                active:bg-muted
              `, props.current === category && 'bg-muted/60')}
            >
              <span className="
                flex size-8 shrink-0 items-center justify-center rounded-md
                border bg-background text-muted-foreground
              "
              >
                <Icon aria-hidden="true" className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{t(`category_${category}`)}</span>
                <span className="block text-xs text-muted-foreground">{t(`category_${category}_hint`)}</span>
              </span>
              {props.current === category && (
                <span className="text-xs text-muted-foreground">
                  {t('category_current')}
                </span>
              )}
            </button>
          );
        })}
      </RowGroup>
    </section>
  );
}

function MoreRow(props: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      className="
        flex min-h-10 w-full items-center gap-3 px-3 text-left text-sm
        text-muted-foreground transition-colors duration-150
        last:rounded-b-md
        hover:bg-muted/60 hover:text-foreground
        focus-visible:relative focus-visible:z-10 focus-visible:outline-2
        focus-visible:outline-ring
      "
    >
      <Plus aria-hidden="true" className="size-4" />
      {props.children}
    </button>
  );
}

function Quantity(props: { id: string; name: string; value: string; onChange: (value: string) => void }) {
  const t = useTranslations('Venues');
  return (
    <span className="flex items-center gap-1.5">
      <span aria-hidden="true" className="text-xs text-muted-foreground">×</span>
      <Input
        id={props.id}
        aria-label={t('item_quantity', { name: props.name })}
        className="h-8 w-16 text-right num"
        type="number"
        inputMode="numeric"
        min={1}
        max={999}
        value={props.value}
        onChange={event => props.onChange(event.target.value)}
      />
    </span>
  );
}

function Faults(props: { count: number }) {
  const t = useTranslations('Venues');
  return props.count > 0 ? <StatusBadge tone="warn">{t('faults', { count: props.count })}</StatusBadge> : null;
}
