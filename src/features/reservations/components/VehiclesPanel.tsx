'use client';

import type { PropertyAction, PropertyRef } from './types';
import type { VehicleDraft } from '@/components/vehicleDrafts';
import type { VehicleKind } from '@/utils/vehicles';
import { Car } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { toDrafts, useVehicleMessages } from '@/components/vehicleDrafts';
import { VehicleFields } from '@/components/VehicleFields';
import { useRouter } from '@/libs/I18nNavigation';
import { SaveVehiclesInput } from '../model';

type Vehicle = { plate: string; kind: VehicleKind; note: string | null };

/**
 * Vehicle details on the reservation page (Unit 14.1, FR-26.1): the stay's vehicles, and with `edit` (the
 * stay is booked or in the house, and the user has `reservation.modify`) a side sheet that replaces them.
 * Hidden when the stay has none and can't take any.
 */
export function VehiclesPanel(props: {
  reservationId: string;
  vehicles: Vehicle[];
  property: PropertyRef;
  edit: { save: PropertyAction } | null;
}) {
  const t = useTranslations('Vehicles');
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const router = useRouter();
  const kinds: Record<VehicleKind, string> = { car: t('kind_car'), motorbike: t('kind_motorbike'), jeep_suv: t('kind_jeep_suv'), van: t('kind_van'), bus: t('kind_bus'), other: t('kind_other') };
  if (props.vehicles.length === 0 && !props.edit) {
    return null;
  }

  return (
    <section aria-labelledby="r-vehicles" className="mt-8 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 id="r-vehicles" className="text-sm font-medium">{t('legend')}</h2>
        {props.edit && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setSaved(false);
              setEditing(true);
            }}
          >
            {props.vehicles.length === 0 ? t('add_first') : t('edit')}
          </Button>
        )}
      </div>
      <p
        aria-live="polite"
        className={saved
          ? 'text-sm text-muted-foreground'
          : `sr-only`}
      >
        {saved ? t('saved') : ''}
      </p>
      {props.vehicles.length === 0
        ? (
            <p className="
              flex items-center gap-2 rounded-md border border-dashed px-4 py-3
              text-sm text-muted-foreground
            "
            >
              <Car aria-hidden="true" className="size-4 shrink-0" />
              {t('none')}
            </p>
          )
        : (
            <ul className="divide-y rounded-md border bg-card">
              {props.vehicles.map(v => (
                <li
                  key={v.plate}
                  className="
                    flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2.5
                    text-sm
                  "
                >
                  <span className="num font-medium">{v.plate}</span>
                  <span className="text-muted-foreground">{kinds[v.kind]}</span>
                  {v.note && (
                    <span className="
                      basis-full text-muted-foreground
                      sm:basis-auto
                    "
                    >
                      {v.note}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
      {props.edit && (
        <Sheet open={editing} onOpenChange={setEditing}>
          <SheetContent className="
            w-full gap-0 overflow-y-auto
            sm:max-w-md
          "
          >
            {editing && (
              <VehiclesForm
                reservationId={props.reservationId}
                initial={toDrafts(props.vehicles)}
                property={props.property}
                save={props.edit.save}
                onDone={() => {
                  setEditing(false);
                  setSaved(true);
                  router.refresh();
                }}
              />
            )}
          </SheetContent>
        </Sheet>
      )}
    </section>
  );
}

function VehiclesForm(props: {
  reservationId: string;
  initial: VehicleDraft[];
  property: PropertyRef;
  save: PropertyAction;
  onDone: () => void;
}) {
  const t = useTranslations('Vehicles');
  const [vehicles, setVehicles] = useState(props.initial);
  const [key] = useState(() => crypto.randomUUID());
  const vehicleMessage = useVehicleMessages();
  const form = useActionForm(
    SaveVehiclesInput,
    input => props.save({ ...props.property, input, idempotencyKey: key }),
    () => props.onDone(),
    {
      explain: vehicleMessage,
      summary: errors => (errors.status ? t('error_closed') : undefined),
    },
  );

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ reservationId: props.reservationId, vehicles });
      }}
    >
      <SheetHeader className="px-5 pt-5 pb-4">
        <SheetTitle>{t('sheet_title')}</SheetTitle>
        <SheetDescription>{t('sheet_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 px-5 pb-5">
        <VehicleFields id="rv-vehicles" value={vehicles} onChange={setVehicles} errors={form.fieldErrors} heading={false} />
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>
          {form.pending ? t('saving') : t('save')}
        </Button>
      </SheetFooter>
    </form>
  );
}
