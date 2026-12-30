'use client';

import type { CheckInFields } from '../model';
import type { RequestUpload, RoomOption, SavedScans } from './types';
import type { VehicleDraft } from '@/components/vehicleDrafts';
import type { ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { toDrafts, useVehicleMessages } from '@/components/vehicleDrafts';
import { VehicleFields } from '@/components/VehicleFields';
import { Link } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { CheckInFieldsInput, MAX_ID_SCANS } from '../model';
import { countryName } from './types';

const READY = new Set(['clean', 'inspected']);
const check = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

type Scan = { key: string; name: string };
/** The vehicles of a guest's last stay here (a server read). */
export type VehicleLookup = (propertySlug: string, guestId: string) => Promise<{ plate: string; kind: VehicleDraft['kind']; note: string | null }[] | null>;

/**
 * Check-in (FR-8.2) as one side sheet, for a booked arrival and for a walk-in alike: the room, the guest's
 * registration details, passport and visa for a foreign guest, ID scans and the signed card. A room that
 * isn't clean or inspected needs an override with a reason, which only `hk.update_status` may give; the
 * server checks every rule again.
 */
export function CheckInForm(props: {
  title: string;
  description: string;
  /** Rooms of the stay's type; null while they load. */
  rooms: RoomOption[] | null;
  guest: { id: string; name: string; nationality: string | null; href: string };
  propertySlug: string;
  can: { overrideRoom: boolean; pii: boolean };
  /** ID scan uploads, when storage is configured. */
  requestUpload: RequestUpload | null;
  /** The scans already on the guest's profile; null without `guest.pii.read`. */
  savedScans: SavedScans | null;
  /** Where to print the registration card before the guest signs; none for a walk-in not yet booked. */
  cardHref: string | null;
  /** The stay's vehicles on file (FR-26.1); saving the check-in replaces them with what the sheet shows. */
  vehicles?: VehicleDraft[];
  /** A returning guest's last vehicles, offered when the stay has none yet (the walk-in). */
  lookupVehicles?: VehicleLookup;
  submit: (fields: CheckInFields) => Promise<ActionResult<unknown>>;
  onDone: (data: unknown) => void;
}) {
  const t = useTranslations('FrontDesk');
  const locale = useLocale();
  const rooms = props.rooms ?? [];
  const [roomId, setRoomId] = useState<string | null>(() => rooms.find(r => r.state === 'current')?.id ?? null);
  const [values, setValues] = useState({ purposeOfVisit: '', arrivedFrom: '', nextDestination: '', passportNo: '', visaNo: '' });
  const [cardSigned, setCardSigned] = useState(false);
  const [notReady, setNotReady] = useState<{ reason: string } | null>(null);
  const [scans, setScans] = useState<Scan[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string[]>([]);
  const [opening, setOpening] = useState<string | null>(null);
  const [openError, setOpenError] = useState(false);
  const savedScans = props.savedScans;
  const guestId = props.guest.id;
  const [vehicles, setVehicles] = useState<VehicleDraft[]>(() => props.vehicles ?? []);
  const [offered, setOffered] = useState<VehicleDraft[]>([]);
  const lookupVehicles = props.lookupVehicles;
  const propertySlug = props.propertySlug;

  useEffect(() => {
    let live = true;
    void lookupVehicles?.(propertySlug, guestId).then(found => live && setOffered(toDrafts(found ?? [])), () => {});
    return () => {
      live = false;
    };
  }, [lookupVehicles, propertySlug, guestId]);

  // What's on file already: a returning guest's passport needn't be scanned again. Keyed on the function,
  // not the `savedScans` object, which is a new object whenever the page re-renders on the server.
  const listScans = savedScans?.list;
  useEffect(() => {
    let live = true;
    void listScans?.(guestId).then(keys => live && setSaved(keys), () => {});
    return () => {
      live = false;
    };
  }, [listScans, guestId]);

  const viewSaved = async (key: string) => {
    if (!savedScans) {
      return;
    }
    setOpenError(false);
    setOpening(key);
    // Open the tab now, while the click still counts as the user's, and point it at the link once signed
    const tab = window.open('', '_blank');
    const result = await savedScans.open({ input: { id: guestId, key } });
    setOpening(null);
    if (result.ok && tab) {
      tab.opener = null;
      tab.location.href = (result.data as { url: string }).url;
    } else {
      tab?.close();
      setOpenError(true);
    }
  };
  const hk: Record<RoomOption['hkStatus'], string> = { clean: t('hk_clean'), dirty: t('hk_dirty'), inspected: t('hk_inspected'), pickup: t('hk_pickup') };
  // Only for a guest from abroad, or one whose nationality isn't on file
  const foreign = props.guest.nationality !== 'NP';
  const chosen = rooms.find(r => r.id === roomId) ?? null;
  const chosenReady = chosen ? READY.has(chosen.hkStatus) && !chosen.outOfService : true;
  const blocked = !chosenReady && !props.can.overrideRoom;

  const vehicleMessage = useVehicleMessages();
  const form = useActionForm(
    CheckInFieldsInput,
    input => props.submit(input),
    result => props.onDone(result.data),
    {
      detailKeys: ['hkStatus', 'outOfService', 'holders', 'nights', 'date', 'status', 'version', 'arrival'],
      explain: (field, reason) => vehicleMessage(field, reason) ?? (field === 'roomNotReady.reason' ? t('error_reason') : reason === 'forbidden' ? t('error_forbidden') : undefined),
      summary: errors => (errors.version
        ? t('error_version')
        : errors.roomId?.[0] === 'not_ready'
          ? t('error_not_ready')
          : errors.roomId?.[0] === 'occupied'
            ? t('error_occupied', { holders: (errors.holders ?? []).join(', ') })
            : errors.roomId?.[0] === 'required'
              ? t('error_room_required')
              : errors.arrival ? t('error_arrival') : errors.status ? t('error_status') : errors.roomTypeId ? t('error_sold_out') : undefined),
    },
  );
  const err = form.fieldErrors;
  const set = (field: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement>) => setValues(v => ({ ...v, [field]: event.target.value }));

  const upload = async (files: FileList | null) => {
    if (!files || !props.requestUpload) {
      return;
    }
    setUploadError(null);
    setUploading(true);
    const added: Scan[] = [];
    for (const file of Array.from(files).slice(0, MAX_ID_SCANS - scans.length)) {
      const target = await props.requestUpload(props.propertySlug, { contentType: file.type, bytes: file.size });
      const sent = target && (await fetch(target.url, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file }).catch(() => null))?.ok;
      if (target && sent) {
        added.push({ key: target.key, name: file.name });
      } else {
        setUploadError(t('scan_failed', { name: file.name }));
      }
    }
    setScans(current => [...current, ...added]);
    setUploading(false);
  };

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({
          roomId: roomId ?? '',
          purposeOfVisit: values.purposeOfVisit,
          arrivedFrom: values.arrivedFrom,
          nextDestination: values.nextDestination,
          cardSigned,
          idScanKeys: scans.map(s => s.key),
          roomNotReady: chosenReady ? null : notReady,
          vehicles,
          // Left out unless typed: blank keeps what is on the guest profile
          ...(props.can.pii && foreign && values.passportNo.trim() !== '' && { passportNo: values.passportNo }),
          ...(props.can.pii && foreign && values.visaNo.trim() !== '' && { visaNo: values.visaNo }),
        });
      }}
    >
      <SheetHeader className="px-5 pt-5 pb-4">
        <SheetTitle>{props.title}</SheetTitle>
        <SheetDescription>{props.description}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-6 px-5 pb-5">
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">{t('room_legend')}</legend>
          {props.rooms === null && <p className="text-sm text-muted-foreground">{t('rooms_loading')}</p>}
          {props.rooms?.length === 0 && (
            <p className="text-sm text-muted-foreground">
              {t('no_rooms')}
            </p>
          )}
          {rooms.length > 0 && (
            <div className="divide-y rounded-md border bg-card">
              {rooms.map((r) => {
                const taken = r.state === 'occupied' || r.state === 'out_of_order';
                const ready = READY.has(r.hkStatus) && !r.outOfService;
                return (
                  <label
                    key={r.id}
                    className={cn(
                      'flex items-center gap-3 px-3 py-2 text-sm',
                      taken
                        ? 'text-muted-foreground'
                        : `
                          cursor-pointer
                          hover:bg-accent
                        `,
                      roomId === r.id && 'bg-accent',
                    )}
                  >
                    <input type="radio" name="checkin-room" className={check} value={r.id} checked={roomId === r.id} disabled={taken} onChange={() => setRoomId(r.id)} />
                    <span className="w-12 num font-medium">{r.number}</span>
                    <span className="flex-1">
                      {r.state === 'occupied'
                        ? t('state_occupied', { holders: r.holders.join(', ') })
                        : r.state === 'out_of_order'
                          ? t('state_out_of_order')
                          : (
                              <>
                                <span className={cn(!ready && `
                                  font-medium text-destructive
                                `)}
                                >
                                  {hk[r.hkStatus]}
                                </span>
                                {r.outOfService && (
                                  <span className="
                                    ml-2 text-xs text-destructive
                                  "
                                  >
                                    {t('state_out_of_service')}
                                  </span>
                                )}
                                {r.state === 'current' && (
                                  <span className="
                                    ml-2 text-xs text-muted-foreground
                                  "
                                  >
                                    {t('state_current')}
                                  </span>
                                )}
                              </>
                            )}
                    </span>
                    {r.floor && <span className="text-xs text-muted-foreground">{t('floor', { floor: r.floor })}</span>}
                  </label>
                );
              })}
            </div>
          )}
          {chosen && !chosenReady && (
            <div className="
              space-y-3 rounded-md border border-destructive/40 p-3 text-sm
            "
            >
              <p className="text-destructive">{chosen.outOfService ? t('not_ready_out_of_service', { room: chosen.number }) : t('not_ready', { room: chosen.number, status: hk[chosen.hkStatus] })}</p>
              {props.can.overrideRoom
                ? (
                    <>
                      <label className="flex items-start gap-2">
                        <input type="checkbox" className={cn('mt-0.5', check)} checked={notReady !== null} onChange={event => setNotReady(event.target.checked ? { reason: '' } : null)} />
                        <span>{t('override')}</span>
                      </label>
                      {notReady && (
                        <Field id="ci-override-reason" label={t('override_reason')} error={err['roomNotReady.reason']}>
                          <Input id="ci-override-reason" value={notReady.reason} onChange={event => setNotReady({ reason: event.target.value })} {...describedBy('ci-override-reason', err['roomNotReady.reason'])} />
                        </Field>
                      )}
                    </>
                  )
                : <p className="text-muted-foreground">{t('override_not_allowed')}</p>}
            </div>
          )}
        </fieldset>

        <section aria-labelledby="ci-guest" className="space-y-3 border-t pt-4">
          <h3 id="ci-guest" className="text-sm font-medium">{t('guest_heading')}</h3>
          <p className="text-sm">
            <Link
              href={props.guest.href}
              target="_blank"
              className="
                font-medium underline-offset-4
                hover:underline
              "
            >
              {props.guest.name}
            </Link>
            <span className="ml-2 text-muted-foreground">{props.guest.nationality ? countryName(props.guest.nationality, locale) : t('nationality_unknown')}</span>
            <span className="block text-xs text-muted-foreground">{t('guest_hint')}</span>
          </p>
          <Field id="ci-purpose" label={t('purpose')} error={err.purposeOfVisit}>
            <Input id="ci-purpose" value={values.purposeOfVisit} onChange={set('purposeOfVisit')} {...describedBy('ci-purpose', err.purposeOfVisit)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field id="ci-from" label={t('arrived_from')} error={err.arrivedFrom}>
              <Input id="ci-from" value={values.arrivedFrom} onChange={set('arrivedFrom')} {...describedBy('ci-from', err.arrivedFrom)} />
            </Field>
            <Field id="ci-next" label={t('next_destination')} error={err.nextDestination}>
              <Input id="ci-next" value={values.nextDestination} onChange={set('nextDestination')} {...describedBy('ci-next', err.nextDestination)} />
            </Field>
          </div>
          {props.can.pii && foreign && (
            <div className="grid grid-cols-2 gap-3">
              <Field id="ci-passport" label={t('passport')} error={err.passportNo}>
                <Input id="ci-passport" autoComplete="off" className="num" value={values.passportNo} onChange={set('passportNo')} {...describedBy('ci-passport', err.passportNo)} />
              </Field>
              <Field id="ci-visa" label={t('visa')} error={err.visaNo}>
                <Input id="ci-visa" autoComplete="off" className="num" value={values.visaNo} onChange={set('visaNo')} {...describedBy('ci-visa', err.visaNo)} />
              </Field>
              <p className="col-span-2 -mt-1 text-xs text-muted-foreground">{t('passport_hint')}</p>
            </div>
          )}
        </section>

        <section
          aria-labelledby="ci-scans"
          className="space-y-2 border-t pt-4"
        >
          <h3 id="ci-scans" className="text-sm font-medium">{t('scans_heading')}</h3>
          {/* Without S3 nothing can be uploaded: say so rather than hide the section */}
          {!props.requestUpload && (
            <div
              role="note"
              className="
                rounded-md border border-signal-warn/40 bg-signal-warn/10 px-3
                py-2 text-sm
              "
            >
              <p className="font-medium">{t('scans_storage_title')}</p>
              <p className="mt-0.5 text-muted-foreground">{t('scans_storage_body')}</p>
            </div>
          )}
          {saved.length > 0 && (
            <div className="space-y-1">
              <p className="text-sm">{t('scans_saved', { count: saved.length })}</p>
              <ul className="flex flex-wrap gap-2">
                {saved.map((key, i) => (
                  <li key={key}>
                    <Button type="button" variant="outline" size="sm" pending={opening === key} onClick={() => void viewSaved(key)}>
                      {opening === key ? t('scan_opening') : t('scan_open', { number: i + 1 })}
                    </Button>
                  </li>
                ))}
              </ul>
              {openError && <p role="alert" className="text-xs text-destructive">{t('scan_open_failed')}</p>}
            </div>
          )}
          {scans.length > 0 && (
            <ul className="divide-y rounded-md border bg-card text-sm">
              {scans.map(s => (
                <li
                  key={s.key}
                  className="
                    flex items-center justify-between gap-3 px-3 py-1.5
                  "
                >
                  <span className="truncate">{s.name}</span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setScans(current => current.filter(x => x.key !== s.key))}>{t('scan_remove')}</Button>
                </li>
              ))}
            </ul>
          )}
          {props.requestUpload && scans.length < MAX_ID_SCANS && (
            <Field id="ci-scan" label={t('scan_add')} hint={uploading ? t('scan_uploading') : t('scan_hint')} error={uploadError ?? err.idScanKeys}>
              <Input
                id="ci-scan"
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,application/pdf"
                disabled={uploading}
                onChange={(event) => {
                  void upload(event.target.files);
                  event.target.value = '';
                }}
                {...describedBy('ci-scan', uploadError ?? err.idScanKeys, true)}
              />
            </Field>
          )}
        </section>

        <div className="border-t pt-4">
          <VehicleFields id="ci-vehicles" value={vehicles} onChange={setVehicles} errors={err} offered={offered} />
        </div>

        <section aria-labelledby="ci-card" className="space-y-2 border-t pt-4">
          <h3 id="ci-card" className="text-sm font-medium">{t('card_heading')}</h3>
          {props.cardHref
            ? (
                <a
                  href={props.cardHref}
                  target="_blank"
                  rel="noopener"
                  className="text-sm underline underline-offset-4"
                >
                  {t('card_print')}
                </a>
              )
            : <p className="text-xs text-muted-foreground">{t('card_after_walk_in')}</p>}
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className={cn('mt-0.5', check)} checked={cardSigned} onChange={event => setCardSigned(event.target.checked)} />
            <span>{t('card_signed')}</span>
          </label>
        </section>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending || uploading} disabled={!chosen || blocked}>
          {form.pending ? t('saving') : chosen ? t('submit', { room: chosen.number }) : t('submit_none')}
        </Button>
      </SheetFooter>
    </form>
  );
}
