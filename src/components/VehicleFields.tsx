'use client';

import type { VehicleDraft } from './vehicleDrafts';
import type { VehicleKind } from '@/utils/vehicles';
import { Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { describedBy, selectClass } from '@/components/form/fieldProps';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/utils/Helpers';
import { MAX_VEHICLES, VEHICLE_KINDS } from '@/utils/vehicles';

/**
 * The optional Vehicle details section (Unit 14.1, FR-26.1): up to 5 vehicles, each a plate, a type and a
 * note. Shared by the booking form, the check-in sheet and the reservation page's sheet. `offered` is the
 * returning guest's last vehicles, added with one press and never by themselves. `errors` are the form's
 * field errors keyed `vehicles.<i>.plate` and so on, and `vehicles` for the list.
 */
export function VehicleFields(props: {
  id: string;
  value: VehicleDraft[];
  onChange: (value: VehicleDraft[]) => void;
  errors?: Record<string, string | undefined>;
  offered?: VehicleDraft[];
  /** Show the section's own heading (off where the host already names it). */
  heading?: boolean;
}) {
  const t = useTranslations('Vehicles');
  const kinds: Record<VehicleKind, string> = { car: t('kind_car'), motorbike: t('kind_motorbike'), jeep_suv: t('kind_jeep_suv'), van: t('kind_van'), bus: t('kind_bus'), other: t('kind_other') };
  const vehicles = props.value;
  const err = props.errors ?? {};
  const full = vehicles.length >= MAX_VEHICLES;
  const offered = vehicles.length === 0 ? (props.offered ?? []) : [];
  const set = (i: number, patch: Partial<VehicleDraft>) => props.onChange(vehicles.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  const listError = err.vehicles;
  // Keyboard-first: a new row takes the focus at its plate; a removed row hands it to the add button
  const focusLater = (target: string) => requestAnimationFrame(() => document.getElementById(target)?.focus());

  return (
    <fieldset className="space-y-2" aria-describedby={listError ? `${props.id}-error` : `${props.id}-hint`}>
      <legend className={cn(props.heading === false
        ? 'sr-only'
        : `mb-1 text-sm font-medium`)}
      >
        {t('legend')}
      </legend>
      <p id={`${props.id}-hint`} className="text-xs text-muted-foreground">{t('hint')}</p>

      {vehicles.length > 0 && (
        <ul className="divide-y rounded-md border bg-card">
          {vehicles.map((v, i) => {
            const row = `${props.id}-${i}`;
            const plateError = err[`vehicles.${i}.plate`];
            const noteError = err[`vehicles.${i}.note`];
            return (
              // Rows have no id of their own: the position is the identity while editing
              // eslint-disable-next-line react/no-array-index-key
              <li key={i} className="space-y-2 p-3">
                <div className="
                  grid grid-cols-[minmax(0,1fr)_8.5rem_auto] items-end gap-2
                "
                >
                  <div className="space-y-1">
                    <Label
                      htmlFor={`${row}-plate`}
                      className="text-xs font-normal text-muted-foreground"
                    >
                      {t('plate')}
                    </Label>
                    <Input
                      id={`${row}-plate`}
                      className="num"
                      autoComplete="off"
                      autoCapitalize="characters"
                      spellCheck={false}
                      maxLength={20}
                      placeholder={t('plate_example')}
                      value={v.plate}
                      onChange={event => set(i, { plate: event.target.value })}
                      {...describedBy(`${row}-plate`, plateError)}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label
                      htmlFor={`${row}-kind`}
                      className="text-xs font-normal text-muted-foreground"
                    >
                      {t('kind')}
                    </Label>
                    <select id={`${row}-kind`} className={selectClass} value={v.kind} onChange={event => set(i, { kind: event.target.value as VehicleKind })}>
                      {VEHICLE_KINDS.map(kind => <option key={kind} value={kind}>{kinds[kind]}</option>)}
                    </select>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t('remove', { plate: v.plate.trim() || t('vehicle_n', { n: i + 1 }) })}
                    onClick={() => {
                      props.onChange(vehicles.filter((_, j) => j !== i));
                      focusLater(`${props.id}-add`);
                    }}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </div>
                {plateError && (
                  <p
                    id={`${row}-plate-error`}
                    className="text-xs text-destructive"
                  >
                    {plateError}
                  </p>
                )}
                <div className="space-y-1">
                  <Label
                    htmlFor={`${row}-note`}
                    className="text-xs font-normal text-muted-foreground"
                  >
                    {t('note')}
                  </Label>
                  <Input
                    id={`${row}-note`}
                    maxLength={100}
                    placeholder={t('note_example')}
                    value={v.note}
                    onChange={event => set(i, { note: event.target.value })}
                    {...describedBy(`${row}-note`, noteError)}
                  />
                  {noteError && (
                    <p
                      id={`${row}-note-error`}
                      className="text-xs text-destructive"
                    >
                      {noteError}
                    </p>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {offered.length > 0 && (
        <div className="
          flex flex-wrap items-center justify-between gap-2 rounded-md border
          border-dashed px-3 py-2 text-sm
        "
        >
          <span>
            {t('offered')}
            {' '}
            <span className="num">{offered.map(v => v.plate).join(', ')}</span>
          </span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              props.onChange(offered.slice(0, MAX_VEHICLES));
              focusLater(`${props.id}-0-plate`);
            }}
          >
            {t('offered_add', { count: offered.length })}
          </Button>
        </div>
      )}

      <div className="flex items-center gap-3">
        <Button
          id={`${props.id}-add`}
          type="button"
          size="sm"
          variant="outline"
          disabled={full}
          onClick={() => {
            props.onChange([...vehicles, { plate: '', kind: 'car', note: '' }]);
            focusLater(`${props.id}-${vehicles.length}-plate`);
          }}
        >
          <Plus aria-hidden="true" />
          {vehicles.length === 0 ? t('add_first') : t('add')}
        </Button>
        {full && <span className="text-xs text-muted-foreground">{t('full', { max: MAX_VEHICLES })}</span>}
      </div>
      {listError && (
        <p
          id={`${props.id}-error`}
          role="alert"
          className="text-xs text-destructive"
        >
          {listError}
        </p>
      )}
    </fieldset>
  );
}
