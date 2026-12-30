'use client';

import type { Scan } from './GuestIdScans';
import type { GuestDetail, GuestIdScanActions, OrgAction } from './types';
import type { ExplainField } from '@/components/form/useActionForm';
import type { ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass, textareaClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Link } from '@/libs/I18nNavigation';
import { COMMON_COUNTRIES, COUNTRY_CODES } from '@/utils/countries';
import { cn } from '@/utils/Helpers';
import { marketOf, MARKETS } from '@/utils/markets';
import { CreateGuestInput, ID_DOC_TYPES, PII_FIELDS, UpdateGuestInput } from '../model';
import { GuestIdScans } from './GuestIdScans';

const check = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

type Pii = { idDocNumber: string; passportNo: string; visaNo: string };

function initialValues(guest: GuestDetail | undefined, name = '') {
  // A new guest can start from a typed name: the first word is the first name, the rest the last name
  const [first = '', ...rest] = name.trim().split(/\s+/);
  return {
    firstName: guest?.firstName ?? first,
    lastName: guest?.lastName ?? rest.join(' '),
    email: guest?.email ?? '',
    phone: guest?.phone ?? '',
    nationality: guest?.nationality ?? '',
    idDocType: guest?.idDocType ?? '',
    dob: guest?.dob ?? '',
    address: { line: guest?.address.line ?? '', city: guest?.address.city ?? '', country: guest?.address.country ?? '' },
    company: guest?.company ?? '',
    notes: guest?.notes ?? '',
    vip: guest?.vip ?? false,
    marketingConsent: guest?.marketingConsent ?? false,
  };
}

/** Country names in the UI language; Nepal, India, China and other frequent ones first. */
function countryOptions(locale: string) {
  let names: Intl.DisplayNames | undefined;
  try {
    names = new Intl.DisplayNames([locale, 'en'], { type: 'region' });
  } catch {}
  const name = (code: string) => names?.of(code) ?? code;
  const rest = COUNTRY_CODES.filter(code => !(COMMON_COUNTRIES as readonly string[]).includes(code))
    .map(code => ({ code, name: name(code) }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));
  return { common: COMMON_COUNTRIES.map(code => ({ code, name: name(code) })), rest };
}

/**
 * Create or edit a guest in the side sheet (FR-5.1). ID document, passport and visa numbers appear only
 * for `guest.pii.read`; when editing, they load through the audited reveal action on request and are sent
 * only once loaded, so a save never blanks PII the user hasn't seen. A same email or phone stops a create
 * with the matching guests listed and a "Create anyway" (FR-5.2).
 */
export function GuestForm(props: {
  guest?: GuestDetail;
  canSeePii: boolean;
  submit: OrgAction;
  reveal: OrgAction;
  /** ID scan uploads and views; shown with `guest.pii.read`. */
  idScans?: GuestIdScanActions;
  /** One idempotency key per opened form. */
  submissionKey: string;
  /** The country whose local numbers get its code: the property's, or the group's single one (Unit 8.1). */
  phoneCountry: string | null;
  /** A new guest's name as the host already has it (typed in a search). */
  initialName?: string;
  /** `values` are the saved profile fields, for a host that shows the guest right away (the booking form). */
  onSaved: (result: { id: string; changed?: boolean }, values: { firstName: string; lastName: string; phone: string; email: string; nationality: string }) => void;
}) {
  const t = useTranslations('Guests');
  const locale = useLocale();
  const dialCode = props.phoneCountry ? MARKETS[marketOf(props.phoneCountry)].dialCode : null;
  const editing = Boolean(props.guest);
  const [values, setValues] = useState(() => initialValues(props.guest, props.initialName));
  // Create: PII fields start empty and are sent. Edit: sent only after "Show" loaded them.
  const [pii, setPii] = useState<Pii | null>(editing ? null : { idDocNumber: '', passportNo: '', visaNo: '' });
  const [revealError, setRevealError] = useState<string | null>(null);
  const [revealing, startReveal] = useTransition();
  // ID scans are PII like the numbers: a create starts with none; an edit loads them with "Show"
  const [scans, setScans] = useState<Scan[] | null>(editing ? null : []);
  const [scanBusy, setScanBusy] = useState(false);
  const [duplicates, setDuplicates] = useState<{ id: string; name: string }[]>([]);
  const set = (key: 'firstName' | 'lastName' | 'email' | 'phone' | 'nationality' | 'idDocType' | 'dob' | 'company' | 'notes') =>
    (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setValues(v => ({ ...v, [key]: event.target.value }));
  const setAddress = (key: 'line' | 'city' | 'country') => (event: React.ChangeEvent<HTMLInputElement>) =>
    setValues(v => ({ ...v, address: { ...v.address, [key]: event.target.value } }));

  const explain: ExplainField = (field, reason) => {
    if (reason === 'duplicate') {
      return field === 'email' ? t('duplicate_email') : t('duplicate_phone');
    }
    if (reason === 'forbidden') {
      return t('error_pii_forbidden');
    }
    switch (field) {
      case 'firstName': return t('invalid_first_name');
      case 'email': return t('invalid_email');
      case 'phone': return values.phone.trim() === '' ? t('required_phone') : t('invalid_phone');
      case 'nationality': return t('required_nationality');
      case 'idScanKeys': return t('scan_invalid');
      case 'dob': return t('invalid_dob');
      default: return undefined;
    }
  };
  const run = async (input: Record<string, unknown>): Promise<ActionResult<unknown>> => {
    const result = await props.submit({ input, idempotencyKey: props.submissionKey });
    const found = result.ok ? undefined : result.error.fieldErrors;
    setDuplicates(found?.duplicates
      ? found.duplicates.map((id, i) => ({ id, name: found.duplicateNames?.[i] || id }))
      : []);
    return result;
  };
  const form = useActionForm(
    (editing ? UpdateGuestInput : CreateGuestInput) as typeof CreateGuestInput,
    input => run(input as Record<string, unknown>),
    result => props.onSaved(result.data as { id: string; changed?: boolean }, values),
    { explain, detailKeys: ['duplicates', 'duplicateNames'], summary: errors => (errors.duplicates ? t('duplicate_summary') : undefined) },
  );
  const err = form.fieldErrors;
  const payload = (ignoreDuplicates = false) => ({
    ...values,
    phoneCountry: props.phoneCountry ?? '',
    ...(props.guest && { id: props.guest.id }),
    ...(props.canSeePii && pii),
    ...(props.canSeePii && props.idScans && scans && { idScanKeys: scans.map(scan => scan.key) }),
    ...(!editing && { ignoreDuplicates }),
  });

  const showPii = () => {
    setRevealError(null);
    startReveal(async () => {
      const result = await props.reveal({ input: { id: props.guest!.id } });
      if (result.ok) {
        const data = result.data as Record<keyof Pii, string | null> & { idScanKeys?: string[] };
        setPii({ idDocNumber: data.idDocNumber ?? '', passportNo: data.passportNo ?? '', visaNo: data.visaNo ?? '' });
        setScans((data.idScanKeys ?? []).map(key => ({ key, name: null })));
      } else {
        setRevealError(t('error_reveal'));
      }
    });
  };
  const countries = countryOptions(locale);
  const piiLabels: Record<keyof Pii, string> = { idDocNumber: t('field_id_doc_number'), passportNo: t('field_passport_no'), visaNo: t('field_visa_no') };
  const docLabels: Record<(typeof ID_DOC_TYPES)[number], string> = {
    citizenship: t('doc_citizenship'),
    passport: t('doc_passport'),
    driving_licence: t('doc_driving_licence'),
    national_id: t('doc_national_id'),
    voter_id: t('doc_voter_id'),
    other: t('doc_other'),
  };

  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (!scanBusy) {
          form.submit(payload());
        }
      }}
    >
      <div className="flex-1 space-y-6 overflow-y-auto px-5 pb-5">
        <p className="text-xs text-muted-foreground">{t('required_note')}</p>
        <fieldset className="space-y-3">
          <legend className="sr-only">{t('section_name')}</legend>
          <div className="grid grid-cols-2 gap-3">
            <Field id="g-first" label={t('field_first_name')} error={err.firstName} required>
              <Input id="g-first" autoComplete="off" aria-required value={values.firstName} onChange={set('firstName')} {...describedBy('g-first', err.firstName)} />
            </Field>
            <Field id="g-last" label={t('field_last_name')} error={err.lastName}>
              <Input id="g-last" autoComplete="off" value={values.lastName} onChange={set('lastName')} {...describedBy('g-last', err.lastName)} />
            </Field>
          </div>
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="mb-3 text-sm font-medium">{t('section_contact')}</legend>
          <Field id="g-phone" label={t('field_phone')} hint={dialCode ? t('phone_hint', { code: `+${dialCode}` }) : t('phone_hint_none')} error={err.phone} required>
            <Input
              id="g-phone"
              type="tel"
              autoComplete="off"
              aria-required
              className="num"
              value={values.phone}
              onChange={set('phone')}
              {...describedBy('g-phone', err.phone, true)}
            />
          </Field>
          <Field id="g-email" label={t('field_email')} error={err.email}>
            <Input id="g-email" type="email" autoComplete="off" value={values.email} onChange={set('email')} {...describedBy('g-email', err.email)} />
          </Field>
          <Field id="g-line" label={t('field_address_line')} error={err['address.line']}>
            <Input id="g-line" autoComplete="off" value={values.address.line} onChange={setAddress('line')} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field id="g-city" label={t('field_city')}>
              <Input id="g-city" autoComplete="off" value={values.address.city} onChange={setAddress('city')} />
            </Field>
            <Field id="g-country" label={t('field_address_country')}>
              <Input id="g-country" autoComplete="off" value={values.address.country} onChange={setAddress('country')} />
            </Field>
          </div>
        </fieldset>

        {duplicates.length > 0 && (
          <div
            role="alert"
            className="space-y-2 rounded-md border px-4 py-3 text-sm"
          >
            <p className="font-medium">{t('duplicate_title')}</p>
            <ul className="space-y-1">
              {duplicates.map(match => (
                <li key={match.id}>
                  <Link className="underline underline-offset-4" href={`/dashboard/guests/${match.id}`}>{match.name}</Link>
                </li>
              ))}
            </ul>
            <Button type="button" size="sm" variant="outline" pending={form.pending} onClick={() => form.submit(payload(true))}>
              {t('create_anyway')}
            </Button>
          </div>
        )}

        <fieldset className="space-y-3">
          <legend className="mb-3 text-sm font-medium">{t('section_profile')}</legend>
          <div className="grid grid-cols-2 gap-3">
            <Field id="g-nationality" label={t('field_nationality')} error={err.nationality} required>
              <select id="g-nationality" className={selectClass} aria-required value={values.nationality} onChange={set('nationality')} {...describedBy('g-nationality', err.nationality)}>
                <option value="" disabled>{t('choose_nationality')}</option>
                <optgroup label={t('countries_common')}>
                  {countries.common.map(c => <option key={c.code} value={c.code}>{c.name}</option>)}
                </optgroup>
                <optgroup label={t('countries_all')}>
                  {countries.rest.map(c => <option key={c.code} value={c.code}>{c.name}</option>)}
                </optgroup>
              </select>
            </Field>
            <Field id="g-dob" label={t('field_dob')} error={err.dob}>
              <Input id="g-dob" type="date" className="num" value={values.dob} onChange={set('dob')} {...describedBy('g-dob', err.dob)} />
            </Field>
          </div>
          <Field id="g-company" label={t('field_company')}>
            <Input id="g-company" autoComplete="off" value={values.company} onChange={set('company')} />
          </Field>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className={cn('mt-0.5', check)} checked={values.vip} onChange={event => setValues(v => ({ ...v, vip: event.target.checked }))} />
            <span>{t('field_vip')}</span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className={cn('mt-0.5', check)} checked={values.marketingConsent} onChange={event => setValues(v => ({ ...v, marketingConsent: event.target.checked }))} />
            <span>
              {t('field_marketing_consent')}
              <span className="block text-xs text-muted-foreground">{t('marketing_consent_hint')}</span>
            </span>
          </label>
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="mb-3 text-sm font-medium">{t('section_documents')}</legend>
          <Field id="g-doc-type" label={t('field_id_doc_type')}>
            <select id="g-doc-type" className={selectClass} value={values.idDocType} onChange={set('idDocType')}>
              <option value="">{t('not_given')}</option>
              {ID_DOC_TYPES.map(type => <option key={type} value={type}>{docLabels[type]}</option>)}
            </select>
          </Field>
          {!props.canSeePii && <p className="text-xs text-muted-foreground">{t('pii_hidden_hint')}</p>}
          {props.canSeePii && pii && PII_FIELDS.map(field => (
            <Field key={field} id={`g-${field}`} label={piiLabels[field]} error={err[field]}>
              <Input
                id={`g-${field}`}
                autoComplete="off"
                className="num"
                value={pii[field]}
                onChange={event => setPii(current => current && { ...current, [field]: event.target.value })}
                {...describedBy(`g-${field}`, err[field])}
              />
            </Field>
          ))}
          {props.canSeePii && props.idScans && scans && (
            <GuestIdScans guestId={props.guest?.id ?? null} scans={scans} onChange={setScans} actions={props.idScans} error={err.idScanKeys} onBusy={setScanBusy} />
          )}
          {props.canSeePii && !pii && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">{t('pii_edit_hint')}</p>
              <Button type="button" size="sm" variant="outline" pending={revealing} onClick={showPii}>{t('show_pii_to_edit')}</Button>
              {revealError && (
                <p
                  role="alert"
                  className="text-xs text-destructive"
                >
                  {revealError}
                </p>
              )}
            </div>
          )}
        </fieldset>

        <Field id="g-notes" label={t('field_notes')} hint={t('notes_hint')}>
          <textarea id="g-notes" className={textareaClass} value={values.notes} onChange={set('notes')} {...describedBy('g-notes', undefined, true)} />
        </Field>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t px-5 py-4">
        <Button type="submit" pending={form.pending} disabled={scanBusy}>{editing ? t('save') : t('create')}</Button>
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
      </div>
    </form>
  );
}
