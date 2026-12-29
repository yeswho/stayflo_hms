'use client';

import type { RegistrationView } from '../queries';
import type { PropertyAction, PropertyRef, RequestUpload } from './types';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatInstant } from '@/utils/nepali-date';
import { MAX_ID_SCANS, UpdateRegistrationInput } from '../model';

const check = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

function Row(props: { label: string; children: React.ReactNode }) {
  return (
    <div className="
      grid grid-cols-[9rem_1fr] gap-3 border-b px-4 py-2.5 text-sm
      max-sm:grid-cols-1 max-sm:gap-0.5
    "
    >
      <dt className="text-muted-foreground">{props.label}</dt>
      <dd>{props.children}</dd>
    </div>
  );
}

/**
 * What the guest declared at check-in (FR-8.2), on the reservation page. ID scans open in a new tab for
 * someone with `guest.pii.read`, through an audited action that returns a one-minute link. With
 * `frontdesk.checkin` (`edit`), the registration can be completed later in a side sheet: the details, a card
 * the guest signed after check-in, and more ID scans.
 */
export function RegistrationPanel(props: {
  reservationId: string;
  registration: RegistrationView;
  property: PropertyRef;
  timezone: string;
  openScan: PropertyAction;
  /** Completing the registration later; null without `frontdesk.checkin`. */
  edit?: { save: PropertyAction; requestUpload: RequestUpload | null } | null;
}) {
  const t = useTranslations('FrontDesk');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const router = useRouter();
  const r = props.registration;
  const time = (iso: string) => formatInstant(iso, locale, props.timezone);
  const value = (text: string | null) => text ?? (
    <span className="text-muted-foreground">
      –
    </span>
  );

  const open = async (key: string) => {
    setError(null);
    setOpening(key);
    // Open the tab now, while the click still counts as the user's, and point it at the link once signed
    const tab = window.open('', '_blank');
    const result = await props.openScan({ ...props.property, input: { reservationId: props.reservationId, key }, idempotencyKey: crypto.randomUUID() });
    setOpening(null);
    if (result.ok && tab) {
      tab.opener = null;
      tab.location.href = (result.data as { url: string }).url;
    } else {
      tab?.close();
      setError(t('scan_open_failed'));
    }
  };

  return (
    <section aria-labelledby="r-registration" className="mt-8 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 id="r-registration" className="text-sm font-medium">{t('registration_heading')}</h2>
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
            {r.signedAt ? t('registration_edit') : t('registration_complete')}
          </Button>
        )}
      </div>
      <p
        aria-live="polite"
        className={saved
          ? 'text-sm text-muted-foreground'
          : `sr-only`}
      >
        {saved ? t('registration_saved') : ''}
      </p>
      <dl className="rounded-md border bg-card">
        <Row label={t('checked_in_at')}>{r.checkedInAt ? <span className="num">{time(r.checkedInAt)}</span> : value(null)}</Row>
        {r.checkedOutAt && (
          <Row label={t('checked_out_at')}>
            <span className="num">
              {time(r.checkedOutAt)}
            </span>
          </Row>
        )}
        <Row label={t('purpose')}>{value(r.purposeOfVisit)}</Row>
        <Row label={t('arrived_from')}>{value(r.arrivedFrom)}</Row>
        <Row label={t('next_destination')}>{value(r.nextDestination)}</Row>
        <Row label={t('card_heading')}>
          {r.signedAt
            ? t('card_signed_at', { time: time(r.signedAt) })
            : (
                <span className="text-muted-foreground">
                  {t('card_not_signed')}
                </span>
              )}
        </Row>
        <div className="
          grid grid-cols-[9rem_1fr] gap-3 px-4 py-2.5 text-sm
          max-sm:grid-cols-1 max-sm:gap-0.5
        "
        >
          <dt className="text-muted-foreground">{t('scans_heading')}</dt>
          <dd>
            {r.scanCount === 0 && <span className="text-muted-foreground">{t('scans_none')}</span>}
            {r.scanCount > 0 && r.scanKeys.length === 0 && t('scans_count', { count: r.scanCount })}
            {r.scanKeys.length > 0 && (
              <span className="flex flex-wrap gap-1">
                {r.scanKeys.map((key, i) => (
                  <Button key={key} type="button" variant="outline" size="sm" disabled={opening !== null} onClick={() => void open(key)}>
                    {opening === key ? t('scan_opening') : t('scan_open', { number: i + 1 })}
                  </Button>
                ))}
              </span>
            )}
            {error && <p role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
          </dd>
        </div>
      </dl>
      {props.edit && (
        <Sheet open={editing} onOpenChange={setEditing}>
          <SheetContent className="
            w-full gap-0 overflow-y-auto
            sm:max-w-md
          "
          >
            {editing && (
              <RegistrationForm
                reservationId={props.reservationId}
                registration={r}
                property={props.property}
                save={props.edit.save}
                requestUpload={props.edit.requestUpload}
                signedText={r.signedAt ? t('card_signed_at', { time: time(r.signedAt) }) : null}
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

type Scan = { key: string; name: string };

/** The side sheet that completes a registration after check-in. */
function RegistrationForm(props: {
  reservationId: string;
  registration: RegistrationView;
  property: PropertyRef;
  save: PropertyAction;
  requestUpload: RequestUpload | null;
  signedText: string | null;
  onDone: () => void;
}) {
  const t = useTranslations('FrontDesk');
  const r = props.registration;
  const [values, setValues] = useState({ purposeOfVisit: r.purposeOfVisit ?? '', arrivedFrom: r.arrivedFrom ?? '', nextDestination: r.nextDestination ?? '' });
  const [cardSigned, setCardSigned] = useState(false);
  const [scans, setScans] = useState<Scan[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const room = MAX_ID_SCANS - r.scanCount - scans.length;
  const form = useActionForm(
    UpdateRegistrationInput,
    input => props.save({ ...props.property, input, idempotencyKey: crypto.randomUUID() }),
    () => props.onDone(),
    {
      detailKeys: ['status'],
      explain: (field, reason) => (field === 'addIdScanKeys' && reason === 'too_many' ? t('registration_too_many', { max: MAX_ID_SCANS }) : undefined),
      summary: errors => (errors.status ? t('error_status') : undefined),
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
    for (const file of Array.from(files).slice(0, room)) {
      const target = await props.requestUpload(props.property.propertySlug, { contentType: file.type, bytes: file.size });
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
        form.submit({ reservationId: props.reservationId, ...values, cardSigned, addIdScanKeys: scans.map(s => s.key) });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('registration_sheet_title')}</SheetTitle>
        <SheetDescription>{t('registration_sheet_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        <Field id="rg-purpose" label={t('purpose')} error={err.purposeOfVisit}>
          <Input id="rg-purpose" value={values.purposeOfVisit} onChange={set('purposeOfVisit')} maxLength={100} {...describedBy('rg-purpose', err.purposeOfVisit)} />
        </Field>
        <div className="
          grid grid-cols-2 gap-4
          max-sm:grid-cols-1
        "
        >
          <Field id="rg-from" label={t('arrived_from')} error={err.arrivedFrom}>
            <Input id="rg-from" value={values.arrivedFrom} onChange={set('arrivedFrom')} maxLength={100} {...describedBy('rg-from', err.arrivedFrom)} />
          </Field>
          <Field id="rg-next" label={t('next_destination')} error={err.nextDestination}>
            <Input id="rg-next" value={values.nextDestination} onChange={set('nextDestination')} maxLength={100} {...describedBy('rg-next', err.nextDestination)} />
          </Field>
        </div>

        <section aria-labelledby="rg-card" className="space-y-2 border-t pt-4">
          <h3 id="rg-card" className="text-sm font-medium">{t('card_heading')}</h3>
          {props.signedText
            ? <p className="text-sm text-muted-foreground">{props.signedText}</p>
            : (
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className={cn('mt-0.5', check)} checked={cardSigned} onChange={event => setCardSigned(event.target.checked)} />
                  <span>
                    {t('card_signed')}
                    <span className="block text-xs text-muted-foreground">{t('registration_signed_hint')}</span>
                  </span>
                </label>
              )}
        </section>

        <section aria-labelledby="rg-scans" className="space-y-2 border-t pt-4">
          <h3 id="rg-scans" className="text-sm font-medium">{t('scans_heading')}</h3>
          <p className="text-sm text-muted-foreground">{r.scanCount === 0 ? t('scans_none') : t('scans_count', { count: r.scanCount })}</p>
          {scans.length > 0 && (
            <ul className="divide-y rounded-md border text-sm">
              {scans.map(s => (
                <li
                  key={s.key}
                  className="
                    flex items-center justify-between gap-2 py-1 pr-1 pl-3
                  "
                >
                  <span className="truncate">{s.name}</span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setScans(current => current.filter(x => x.key !== s.key))}>{t('scan_remove')}</Button>
                </li>
              ))}
            </ul>
          )}
          {props.requestUpload && room > 0 && (
            <Field id="rg-scan" label={t('scan_add')} hint={uploading ? t('scan_uploading') : t('scan_hint')} error={uploadError ?? err.addIdScanKeys}>
              <Input
                id="rg-scan"
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp,application/pdf"
                disabled={uploading}
                onChange={(event) => {
                  void upload(event.target.files);
                  event.target.value = '';
                }}
                {...describedBy('rg-scan', uploadError ?? err.addIdScanKeys, true)}
              />
            </Field>
          )}
          {room <= 0 && <p className="text-xs text-muted-foreground">{t('registration_scans_full', { max: MAX_ID_SCANS })}</p>}
        </section>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending} disabled={uploading}>{form.pending ? t('registration_saving') : t('registration_save')}</Button>
      </SheetFooter>
    </form>
  );
}
