'use client';

import type { GatewaySettingsView } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useRouter } from '@/libs/I18nNavigation';
import { formatInstant } from '@/utils/nepali-date';
import { SaveGatewayInput } from '../model';
import { CopyField } from './CopyField';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type Provider = 'khalti' | 'fonepay' | 'stripe' | 'razorpay';
type CredentialField = 'merchantCode' | 'username' | 'password' | 'secretKey' | 'keyId' | 'webhookSecret';

/**
 * What each provider asks for, in the order its merchant dashboard lists them. Secrets are masked.
 * `label` when the provider calls a field something else (Razorpay's "key secret").
 */
const FIELDS: Record<Provider, ReadonlyArray<{ name: CredentialField; secret: boolean; label?: 'field_secretKey_razorpay' }>> = {
  khalti: [{ name: 'secretKey', secret: true }],
  fonepay: [
    { name: 'merchantCode', secret: false },
    { name: 'username', secret: false },
    { name: 'password', secret: true },
    { name: 'secretKey', secret: true },
  ],
  // Unit 12.4: the hotel's own accounts, and the secret that signs the events they send this property
  stripe: [
    { name: 'secretKey', secret: true },
    { name: 'webhookSecret', secret: true },
  ],
  razorpay: [
    { name: 'keyId', secret: false },
    { name: 'secretKey', secret: true, label: 'field_secretKey_razorpay' },
    { name: 'webhookSecret', secret: true },
  ],
};

const control = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

const blank = (provider: Provider) => Object.fromEntries(FIELDS[provider].map(field => [field.name, ''])) as Partial<Record<CredentialField, string>>;

/**
 * One gateway for this property (FR-11.5, Units 4.5–4.6): on or off, sandbox or live, and its
 * credentials. They are write-only: the page only says whether they're saved, and blank fields keep them.
 * Fonepay also shows the notification URL to give Fonepay for this property.
 */
export function GatewaySettings(props: {
  provider: Provider;
  settings: GatewaySettingsView;
  property: { propertySlug: string; propertyId: string };
  /** The property's time zone, for when the keys were saved. */
  timezone: string;
  save: PropertyAction | null;
  notifyUrl?: string;
  /** Stripe and Razorpay (Unit 12.4): the URL to add as this property's webhook endpoint. */
  webhookUrl?: string;
}) {
  const t = useTranslations('Gateways');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const { provider, settings } = props;
  const name = t(provider);
  const [values, setValues] = useState({ enabled: settings.enabled, testMode: settings.testMode });
  const [credentials, setCredentials] = useState(() => blank(provider));
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [saved, setSaved] = useState(false);
  const form = useActionForm(
    SaveGatewayInput,
    input => props.save!({ ...props.property, input, idempotencyKey: key }),
    () => {
      setSaved(true);
      setKey(crypto.randomUUID());
      setCredentials(blank(provider));
      router.refresh();
    },
    {
      explain: (_field, reason) => (reason === 'required'
        ? t('error_required', { provider: name })
        : reason === 'no_encryption'
          ? t('error_no_encryption')
          : reason === 'live_key_in_test' || reason === 'test_key_in_live'
            ? t('error_mode_key', { provider: name, key: reason === 'test_key_in_live' ? 'test' : 'live', mode: reason === 'test_key_in_live' ? 'live' : 'test' })
            : t('error_format', { provider: name })),
    },
  );
  const err = form.fieldErrors;
  const readOnly = !props.save;
  const savedAt = settings.keySavedAt
    ? formatInstant(settings.keySavedAt, locale, props.timezone)
    : null;
  const fields = FIELDS[provider];
  const id = (field: string) => `${provider}-${field}`;

  return (
    <section
      aria-labelledby={id('heading')}
      className="max-w-xl rounded-lg border bg-card"
    >
      <div className="border-b px-5 py-4">
        <h2 id={id('heading')} className="text-base font-semibold">{name}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t(`${provider}_description`)}</p>
      </div>
      {!settings.encryptionReady && (
        <p role="note" className="border-b px-5 py-3 text-sm">{t('no_encryption')}</p>
      )}
      <form
        noValidate
        className="space-y-5 px-5 py-4"
        onSubmit={(event) => {
          event.preventDefault();
          setSaved(false);
          form.submit({ provider, ...values, ...credentials });
        }}
      >
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className={control} disabled={readOnly} checked={values.enabled} onChange={event => setValues(v => ({ ...v, enabled: event.target.checked }))} />
          {t('enabled', { provider: name })}
        </label>

        <fieldset className="space-y-2" disabled={readOnly}>
          <legend className="text-sm font-medium">{t('mode')}</legend>
          {([true, false] as const).map(test => (
            <label key={String(test)} className="flex items-start gap-2 text-sm">
              <input
                type="radio"
                name={id('mode')}
                className={`
                  mt-0.5
                  ${control}
                `}
                checked={values.testMode === test}
                onChange={() => setValues(v => ({ ...v, testMode: test }))}
              />
              <span>
                {test ? t('mode_test') : t('mode_live')}
                <span className="block text-xs text-muted-foreground">{test ? t('mode_test_hint', { provider: name }) : t('mode_live_hint')}</span>
              </span>
            </label>
          ))}
        </fieldset>

        {fields.map((field, index) => {
          const last = index === fields.length - 1;
          const hint = !last ? undefined : savedAt ? t(fields.length > 1 ? 'credentials_saved' : 'key_saved', { date: savedAt }) : t(`${provider}_key_none`);
          return (
            <Field key={field.name} id={id(field.name)} label={t(field.label ?? `field_${field.name}`)} hint={hint} error={err[field.name]}>
              <Input
                id={id(field.name)}
                type={field.secret ? 'password' : 'text'}
                autoComplete="off"
                spellCheck={false}
                disabled={readOnly}
                placeholder={savedAt ? t('key_placeholder_saved') : ''}
                className="num"
                value={credentials[field.name] ?? ''}
                onChange={event => setCredentials(c => ({ ...c, [field.name]: event.target.value }))}
                {...describedBy(id(field.name), err[field.name], Boolean(hint))}
              />
            </Field>
          );
        })}

        {props.notifyUrl && (
          <CopyField id={id('notify')} label={t('notify_url')} hint={t('notify_url_hint')} value={props.notifyUrl} />
        )}
        {props.webhookUrl && (provider === 'stripe' || provider === 'razorpay') && (
          <CopyField id={id('webhook')} label={t('webhook_url')} hint={t(`${provider}_webhook_hint`)} value={props.webhookUrl} />
        )}

        {!readOnly && (
          <div className="flex items-center gap-3">
            <Button type="submit" pending={form.pending}>{form.pending ? t('saving') : t('save')}</Button>
            <p role="status" className="text-sm text-muted-foreground">{saved ? t('saved') : ''}</p>
          </div>
        )}
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
      </form>
    </section>
  );
}
