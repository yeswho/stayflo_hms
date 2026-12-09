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
import { SaveGatewayInput } from '../model';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;

const control = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

/**
 * Khalti for this property (FR-11.5, Unit 4.5): on or off, sandbox or live, and its secret key. The key is
 * write-only: the page only says whether one is saved, and a blank field keeps it.
 */
export function GatewaySettings(props: {
  khalti: GatewaySettingsView;
  property: { propertySlug: string; propertyId: string };
  save: PropertyAction | null;
}) {
  const t = useTranslations('Gateways');
  const locale = useLocale();
  const router = useRouter();
  const [values, setValues] = useState({ enabled: props.khalti.enabled, testMode: props.khalti.testMode, secretKey: '' });
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [saved, setSaved] = useState(false);
  const form = useActionForm(
    SaveGatewayInput,
    input => props.save!({ ...props.property, input, idempotencyKey: key }),
    () => {
      setSaved(true);
      setKey(crypto.randomUUID());
      setValues(v => ({ ...v, secretKey: '' }));
      router.refresh();
    },
    {
      explain: (field, reason) => (field === 'secretKey'
        ? reason === 'required' ? t('error_key_required') : reason === 'no_encryption' ? t('error_no_encryption') : t('error_key_format')
        : undefined),
    },
  );
  const err = form.fieldErrors;
  const readOnly = !props.save;
  const savedAt = props.khalti.keySavedAt
    ? new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(props.khalti.keySavedAt))
    : null;

  return (
    <section
      aria-labelledby="khalti-heading"
      className="max-w-xl rounded-lg border bg-card"
    >
      <div className="border-b px-5 py-4">
        <h2 id="khalti-heading" className="text-base font-semibold">{t('khalti')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('khalti_description')}</p>
      </div>
      {!props.khalti.encryptionReady && (
        <p role="note" className="border-b px-5 py-3 text-sm">{t('no_encryption')}</p>
      )}
      <form
        noValidate
        className="space-y-5 px-5 py-4"
        onSubmit={(event) => {
          event.preventDefault();
          setSaved(false);
          form.submit({ provider: 'khalti', ...values });
        }}
      >
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className={control} disabled={readOnly} checked={values.enabled} onChange={event => setValues(v => ({ ...v, enabled: event.target.checked }))} />
          {t('enabled')}
        </label>

        <fieldset className="space-y-2" disabled={readOnly}>
          <legend className="text-sm font-medium">{t('mode')}</legend>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="mode"
              className={`
                mt-0.5
                ${control}
              `}
              checked={values.testMode}
              onChange={() => setValues(v => ({ ...v, testMode: true }))}
            />
            <span>
              {t('mode_test')}
              <span className="block text-xs text-muted-foreground">{t('mode_test_hint')}</span>
            </span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="mode"
              className={`
                mt-0.5
                ${control}
              `}
              checked={!values.testMode}
              onChange={() => setValues(v => ({ ...v, testMode: false }))}
            />
            <span>
              {t('mode_live')}
              <span className="block text-xs text-muted-foreground">{t('mode_live_hint')}</span>
            </span>
          </label>
        </fieldset>

        <Field
          id="g-key"
          label={t('secret_key')}
          hint={savedAt ? t('key_saved', { date: savedAt }) : t('key_none')}
          error={err.secretKey}
        >
          <Input
            id="g-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            disabled={readOnly}
            placeholder={savedAt ? t('key_placeholder_saved') : ''}
            className="num"
            value={values.secretKey}
            onChange={event => setValues(v => ({ ...v, secretKey: event.target.value }))}
            {...describedBy('g-key', err.secretKey, true)}
          />
        </Field>

        {!readOnly && (
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={form.pending}>{form.pending ? t('saving') : t('save')}</Button>
            <p role="status" className="text-sm text-muted-foreground">{saved ? t('saved') : ''}</p>
          </div>
        )}
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
      </form>
    </section>
  );
}
