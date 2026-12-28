'use client';

import type { PropertyFormValues } from './propertyFormValues';
import type { ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { COMMON_COUNTRIES, COUNTRY_CODES } from '@/utils/countries';
import { FISCAL_CALENDARS } from '@/utils/fiscal-year';
import { marketOf, MARKETS, normalizeTaxId, TAX_ID_INPUT, taxIdError } from '@/utils/markets';

// Fixed lists, so the server and the browser render the same options. The saved value is always added.
const TIME_ZONES = [
  'Asia/Kathmandu',
  'Asia/Kolkata',
  'Asia/Thimphu',
  'Asia/Dhaka',
  'Asia/Colombo',
  'Asia/Karachi',
  'Asia/Dubai',
  'Asia/Bangkok',
  'Asia/Singapore',
  'Asia/Kuala_Lumpur',
  'Asia/Jakarta',
  'Asia/Shanghai',
  'Asia/Hong_Kong',
  'Asia/Tokyo',
  'Asia/Seoul',
  'Asia/Riyadh',
  'Asia/Qatar',
  'Asia/Jerusalem',
  'Europe/London',
  'Europe/Lisbon',
  'Europe/Paris',
  'Europe/Berlin',
  'Europe/Madrid',
  'Europe/Rome',
  'Europe/Amsterdam',
  'Europe/Zurich',
  'Europe/Athens',
  'Europe/Istanbul',
  'Europe/Moscow',
  'Africa/Cairo',
  'Africa/Nairobi',
  'Africa/Lagos',
  'Africa/Johannesburg',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Toronto',
  'America/Mexico_City',
  'America/Bogota',
  'America/Lima',
  'America/Sao_Paulo',
  'America/Buenos_Aires',
  'Australia/Sydney',
  'Australia/Perth',
  'Pacific/Auckland',
  'Indian/Maldives',
  'Indian/Mauritius',
  'UTC',
];
const CURRENCIES = [
  'NPR',
  'INR',
  'USD',
  'EUR',
  'GBP',
  'BTN',
  'BDT',
  'LKR',
  'PKR',
  'MVR',
  'AED',
  'SAR',
  'QAR',
  'THB',
  'SGD',
  'MYR',
  'IDR',
  'CNY',
  'HKD',
  'JPY',
  'KRW',
  'AUD',
  'NZD',
  'CAD',
  'CHF',
  'ZAR',
  'KES',
  'EGP',
  'TRY',
  'BRL',
  'MXN',
];
const ADDRESS_FIELDS = ['line1', 'city', 'district', 'province', 'postalCode'] as const;

const inputClass = 'w-full rounded-md border bg-background px-3 py-2 text-sm disabled:opacity-60';

function slugify(name: string) {
  return name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
}

function Field(props: { id: string; label: string; hint?: string; error?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <label htmlFor={props.id} className="text-sm font-medium">{props.label}</label>
      {props.children}
      {props.error
        ? <p className="text-xs text-destructive">{props.error}</p>
        : props.hint && <p className="text-xs text-muted-foreground">{props.hint}</p>}
    </div>
  );
}

/**
 * Create form (`mode="create"`) and settings form (`mode="edit"`) for a property (PRD FR-1.2).
 * Slug and currency are set once at creation. `readOnly` shows the settings with inputs disabled.
 */
export function PropertyForm(props: {
  mode: 'create' | 'edit';
  initial: PropertyFormValues;
  readOnly?: boolean;
  onSubmit: (values: PropertyFormValues) => Promise<ActionResult<unknown>>;
  onSaved?: (values: PropertyFormValues) => void;
  /** Inside a surface that already frames it (the setup wizard's step): no card of its own. */
  bare?: boolean;
}) {
  const t = useTranslations('PropertyForm');
  const locale = useLocale();
  const [values, setValues] = useState(props.initial);
  const [slugEdited, setSlugEdited] = useState(props.mode === 'edit');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<{ kind: 'saved' | 'error'; message: string } | null>(null);
  const [pending, startTransition] = useTransition();
  const disabled = pending || props.readOnly;
  const fixed = props.mode === 'edit';

  const set = <K extends keyof PropertyFormValues>(key: K, value: PropertyFormValues[K]) =>
    setValues(current => ({ ...current, [key]: value }));
  // A new country brings its market's defaults; a market without one (OTHER) keeps the currency and
  // takes the browser's time zone.
  const setCountry = (country: string) => {
    const market = MARKETS[marketOf(country)];
    setValues(current => ({
      ...current,
      country,
      currency: market.currency ?? current.currency,
      timezone: market.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
      fiscalCalendar: market.fiscalCalendar,
    }));
  };
  const taxIdKind = MARKETS[marketOf(values.country)].taxId;
  const countryName = (code: string) => new Intl.DisplayNames([locale], { type: 'region' }).of(code) ?? code;
  const otherCountries = COUNTRY_CODES
    .filter(code => !(COMMON_COUNTRIES as readonly string[]).includes(code))
    .map(code => ({ code, name: countryName(code) }))
    .sort((a, b) => a.name.localeCompare(b.name, locale));

  const setAddress = (key: (typeof ADDRESS_FIELDS)[number], value: string) =>
    setValues(current => ({ ...current, address: { ...current.address, [key]: value } }));

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setStatus(null);
    setErrors({});
    // The market's tax ID rule, before anything is sent (the server checks it again)
    if (values.taxId && taxIdError(taxIdKind, normalizeTaxId(values.taxId))) {
      setErrors({ taxId: t(`tax_id_error_${taxIdKind}`) });
      setStatus({ kind: 'error', message: t('error_fields') });
      return;
    }
    startTransition(async () => {
      const result = await props.onSubmit(values);
      if (result.ok) {
        setStatus({ kind: 'saved', message: t('saved') });
        props.onSaved?.(values);
        return;
      }
      const { code, fieldErrors = {} } = result.error;
      setErrors(Object.fromEntries(Object.keys(fieldErrors).map((key) => {
        if (key === 'taxId') {
          return [key, t(`tax_id_error_${taxIdKind}`)];
        }
        return [key, key === 'slug' && code === 'CONFLICT' ? t('slug_taken') : t('field_invalid')];
      })));
      const message = code === 'FORBIDDEN'
        ? t('error_forbidden')
        : code === 'VALIDATION_ERROR' || code === 'CONFLICT' ? t('error_fields') : t('error_generic');
      setStatus({ kind: 'error', message });
    });
  };

  return (
    <form
      onSubmit={submit}
      className={props.bare
        ? 'space-y-6'
        : `space-y-6 rounded-md border bg-card p-5`}
      noValidate
    >
      <div className="
        grid gap-4
        sm:grid-cols-2
      "
      >
        <Field id="property-name" label={t('name')} error={errors.name}>
          <input
            id="property-name"
            className={inputClass}
            value={values.name}
            disabled={disabled}
            maxLength={120}
            onChange={(event) => {
              set('name', event.target.value);
              if (!slugEdited) {
                set('slug', slugify(event.target.value));
              }
            }}
          />
        </Field>

        <Field
          id="property-slug"
          label={t('slug')}
          error={errors.slug}
          hint={fixed ? t('fixed_hint') : t('slug_hint', { slug: values.slug || 'lakeside' })}
        >
          <input
            id="property-slug"
            className={inputClass}
            value={values.slug}
            disabled={disabled || fixed}
            maxLength={48}
            onChange={(event) => {
              setSlugEdited(true);
              set('slug', event.target.value.toLowerCase());
            }}
          />
        </Field>

        <Field id="property-country" label={t('country')} error={errors.country} hint={fixed ? t('fixed_hint') : t('country_hint')}>
          <select
            id="property-country"
            className={inputClass}
            value={values.country}
            disabled={disabled || fixed}
            onChange={event => setCountry(event.target.value)}
          >
            <optgroup label={t('countries_common')}>
              {COMMON_COUNTRIES.map(code => <option key={code} value={code}>{countryName(code)}</option>)}
            </optgroup>
            <optgroup label={t('countries_all')}>
              {otherCountries.map(c => <option key={c.code} value={c.code}>{c.name}</option>)}
            </optgroup>
          </select>
        </Field>

        <Field id="property-currency" label={t('currency')} error={errors.currency} hint={fixed ? t('fixed_hint') : undefined}>
          <select
            id="property-currency"
            className={inputClass}
            value={values.currency}
            disabled={disabled || fixed}
            onChange={event => set('currency', event.target.value)}
          >
            {[...new Set([values.currency, ...CURRENCIES])].map(code => <option key={code} value={code}>{code}</option>)}
          </select>
        </Field>

        <Field id="property-timezone" label={t('timezone')} error={errors.timezone} hint={fixed ? t('timezone_hint') : undefined}>
          <select
            id="property-timezone"
            className={inputClass}
            value={values.timezone}
            disabled={disabled}
            onChange={event => set('timezone', event.target.value)}
          >
            {[...new Set([values.timezone, ...TIME_ZONES])].map(zone => <option key={zone} value={zone}>{zone}</option>)}
          </select>
        </Field>

        <Field id="property-fiscal" label={t('fiscal_calendar')} error={errors.fiscalCalendar}>
          <select
            id="property-fiscal"
            className={inputClass}
            value={values.fiscalCalendar}
            disabled={disabled}
            onChange={event => set('fiscalCalendar', event.target.value as PropertyFormValues['fiscalCalendar'])}
          >
            {FISCAL_CALENDARS.map(calendar => <option key={calendar} value={calendar}>{t(`fiscal_${calendar}`)}</option>)}
          </select>
        </Field>

        <Field id="property-tax-id" label={t(`tax_id_${taxIdKind}`)} error={errors.taxId} hint={t(`tax_id_hint_${taxIdKind}`)}>
          <input
            id="property-tax-id"
            className={`
              ${inputClass}
              num uppercase
            `}
            value={values.taxId}
            disabled={disabled}
            autoComplete="off"
            spellCheck={false}
            {...TAX_ID_INPUT[taxIdKind]}
            onChange={event => set('taxId', event.target.value)}
          />
        </Field>

        <Field id="property-checkin" label={t('checkin_time')} error={errors.checkinTime}>
          <input
            id="property-checkin"
            type="time"
            className={inputClass}
            value={values.checkinTime}
            disabled={disabled}
            onChange={event => set('checkinTime', event.target.value)}
          />
        </Field>

        <Field id="property-checkout" label={t('checkout_time')} error={errors.checkoutTime}>
          <input
            id="property-checkout"
            type="time"
            className={inputClass}
            value={values.checkoutTime}
            disabled={disabled}
            onChange={event => set('checkoutTime', event.target.value)}
          />
        </Field>

        <Field id="property-night-audit" label={t('night_audit_time')} error={errors.nightAuditTime} hint={t('night_audit_time_hint')}>
          <input
            id="property-night-audit"
            type="time"
            className={inputClass}
            value={values.nightAuditTime}
            disabled={disabled}
            onChange={event => set('nightAuditTime', event.target.value)}
          />
        </Field>
      </div>

      <fieldset className="
        grid gap-4
        sm:grid-cols-2
      "
      >
        <legend className="mb-2 text-sm font-semibold">{t('address')}</legend>
        {errors.address && (
          <p className="
            text-xs text-destructive
            sm:col-span-2
          "
          >
            {errors.address}
          </p>
        )}
        {ADDRESS_FIELDS.map(key => (
          <Field key={key} id={`property-address-${key}`} label={t(`address_${key}`)}>
            <input
              id={`property-address-${key}`}
              className={inputClass}
              value={values.address[key]}
              disabled={disabled}
              onChange={event => setAddress(key, event.target.value)}
            />
          </Field>
        ))}
      </fieldset>

      {!props.readOnly && (
        <div className="flex items-center gap-4">
          <Button type="submit" pending={pending}>
            {props.mode === 'create' ? t('create_button') : t('save_button')}
          </Button>
          {status && (
            <p
              role="status"
              className={status.kind === 'error'
                ? `text-sm text-destructive`
                : `text-sm text-muted-foreground`}
            >
              {status.message}
            </p>
          )}
        </div>
      )}
    </form>
  );
}
