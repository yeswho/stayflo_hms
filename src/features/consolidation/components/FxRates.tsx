'use client';

import type { FxRateView, FxSetup } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { Landmark } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { Field } from '@/components/form/Field';
import { describedBy } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { addDays } from '@/utils/BusinessDate';
import { cn } from '@/utils/Helpers';
import { formatAd, toDevanagariDigits } from '@/utils/nepali-date';
import { SaveFxRateInput, SaveGroupSettingsInput } from '../model';

type OrgAction = (call: ActionCall<'org'>) => Promise<ActionResult<unknown>>;
type Actions = { saveSettings: OrgAction; saveRate: OrgAction; deleteRate: OrgAction; fetchNrb: OrgAction };

const check = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

/** Days of NRB rates "Fetch NRB rates" asks for: the last week. */
const FETCH_DAYS = 7;

/**
 * The group's reporting currency and exchange rates (Unit 11.4): the currency every property is converted
 * into, Nepal Rastra Bank's daily rates on or off, and the last 90 days of rates, each entered by hand or
 * from NRB, with add, change and remove. A rate is how many of the second currency one of the first buys.
 */
export function FxRates(props: { setup: FxSetup; actions: Actions }) {
  const t = useTranslations('FxRates');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const { setup } = props;
  const [editing, setEditing] = useState<FxRateView | 'new' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startPending] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [settings, setSettings] = useState({ reportingCurrency: setup.reportingCurrency, nrbFeed: setup.nrbFeed });
  const done = (message: string) => {
    setNotice(message);
    setError(null);
    router.refresh();
  };
  const run = (key: string, fn: () => Promise<ActionResult<unknown>>, ok: (data: unknown) => string) => {
    setNotice(null);
    setError(null);
    setBusy(key);
    startPending(async () => {
      const result = await fn();
      if (result.ok) {
        done(ok(result.data));
      } else {
        setError(result.error.code === 'FORBIDDEN' ? t('error_forbidden') : t('error_generic'));
      }
    });
  };
  const currencies = [...new Set([...setup.currencies, settings.reportingCurrency])].sort();
  // Pad every rate to the longest fraction in the list so the decimal points line up (the stored value is unchanged)
  const digits = (text: string) => (locale === 'ne' ? toDevanagariDigits(text) : text);
  const places = Math.max(0, ...setup.rates.map(r => r.rate.split('.')[1]?.length ?? 0));
  const aligned = (rate: string) => {
    const [whole, fraction = ''] = rate.split('.');
    return places === 0 ? rate : `${whole}.${fraction.padEnd(places, '0')}`;
  };

  return (
    <div className="space-y-6">
      <section
        aria-labelledby="fx-settings"
        className="space-y-3 rounded-md border bg-card p-4"
      >
        <h2 id="fx-settings" className="text-base font-semibold">{t('settings_title')}</h2>
        <form
          noValidate
          className="flex flex-wrap items-end gap-x-6 gap-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            const parsed = SaveGroupSettingsInput.safeParse(settings);
            if (!parsed.success) {
              setError(t('error_currency'));
              return;
            }
            run('settings', () => props.actions.saveSettings({ input: parsed.data }), data => ((data as { backfill: boolean }).backfill ? t('saved_backfill') : t('saved')));
          }}
        >
          <Field
            id="fx-reporting"
            label={t('reporting_currency')}
            hint={t('reporting_currency_hint')}
            className="w-56 space-y-1.5"
          >
            <Input
              id="fx-reporting"
              list="fx-currencies"
              className="num uppercase"
              maxLength={3}
              value={settings.reportingCurrency}
              onChange={event => setSettings(s => ({ ...s, reportingCurrency: event.target.value.toUpperCase() }))}
              {...describedBy('fx-reporting', undefined, true)}
            />
          </Field>
          <label className="flex max-w-sm items-start gap-2 pb-1 text-sm">
            <input
              type="checkbox"
              className={`
                mt-0.5
                ${check}
              `}
              checked={settings.nrbFeed}
              onChange={event => setSettings(s => ({ ...s, nrbFeed: event.target.checked }))}
            />
            <span>
              {t('nrb_feed')}
              <span className="block text-xs text-muted-foreground">{t('nrb_feed_hint')}</span>
            </span>
          </label>
          <Button type="submit" pending={pending && busy === 'settings'}>{t('save')}</Button>
        </form>
        <datalist id="fx-currencies">
          {currencies.map(code => <option key={code} value={code} />)}
        </datalist>
      </section>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{t('rates_title')}</h2>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            pending={pending && busy === 'nrb'}
            onClick={() => run('nrb', () => props.actions.fetchNrb({ input: { from: addDays(setup.today, -(FETCH_DAYS - 1)), to: setup.today }, idempotencyKey: crypto.randomUUID() }), () => t('nrb_queued'))}
          >
            {t('fetch_nrb')}
          </Button>
          <Button
            type="button"
            onClick={() => {
              setNotice(null);
              setEditing('new');
            }}
          >
            {t('add_rate')}
          </Button>
        </div>
      </div>
      {(notice || error) && (
        <p
          role={error ? 'alert' : 'status'}
          className={cn('text-sm', error
            ? `text-destructive`
            : `text-muted-foreground`)}
        >
          {error ?? notice}
        </p>
      )}

      {setup.rates.length === 0
        ? (
            <EmptyState
              icon={Landmark}
              title={t('empty_title')}
              description={t('empty_body', { currency: settings.reportingCurrency })}
            />
          )
        : (
            <div className="overflow-x-auto rounded-md border bg-card">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('rates_title')}</caption>
                <thead className="text-left text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th
                      scope="col"
                      className="
                        px-3 py-2 font-medium
                        sm:px-4
                      "
                    >
                      {t('col_date')}
                    </th>
                    <th
                      scope="col"
                      className="
                        hidden px-3 py-2 font-medium
                        sm:table-cell sm:px-4
                      "
                    >
                      {t('col_pair')}
                    </th>
                    <th
                      scope="col"
                      className="
                        px-3 py-2 text-right font-medium
                        sm:px-4
                      "
                    >
                      {t('col_rate')}
                    </th>
                    <th
                      scope="col"
                      className="
                        hidden px-3 py-2 font-medium
                        sm:table-cell sm:px-4
                      "
                    >
                      {t('col_source')}
                    </th>
                    <th
                      scope="col"
                      className="
                        px-3 py-2
                        sm:px-4
                      "
                    >
                      <span className="sr-only">
                        {t('col_actions')}
                      </span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {setup.rates.map(r => (
                    <tr key={r.id}>
                      <td className="
                        px-3 py-2 num whitespace-nowrap
                        sm:px-4
                      "
                      >
                        {formatAd(r.rateDate, locale)}
                        {/* On a phone the pair sits under the date, so Edit and Remove stay on screen */}
                        <span className="
                          block text-xs text-muted-foreground
                          sm:hidden
                        "
                        >
                          {t('pair', { base: r.baseCurrency, quote: r.quoteCurrency })}
                        </span>
                      </td>
                      <td className="
                        hidden px-3 py-2 num whitespace-nowrap
                        sm:table-cell sm:px-4
                      "
                      >
                        {t('pair', { base: r.baseCurrency, quote: r.quoteCurrency })}
                      </td>
                      <td className="
                        px-3 py-2 text-right num
                        sm:px-4
                      "
                      >
                        {digits(aligned(r.rate))}
                      </td>
                      <td className="
                        hidden px-3 py-2
                        sm:table-cell sm:px-4
                      "
                      >
                        <StatusBadge tone={r.source === 'nrb' ? 'info' : 'neutral'}>{r.source === 'nrb' ? t('source_nrb') : t('source_manual')}</StatusBadge>
                      </td>
                      <td className="
                        py-1 pr-1 text-right whitespace-nowrap
                        sm:px-2
                      "
                      >
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={t('edit_rate', { pair: t('pair', { base: r.baseCurrency, quote: r.quoteCurrency }), date: formatAd(r.rateDate, locale) })}
                          onClick={() => {
                            setNotice(null);
                            setEditing(r);
                          }}
                        >
                          {t('edit')}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          pending={pending && busy === r.id}
                          aria-label={t('delete_rate', { pair: t('pair', { base: r.baseCurrency, quote: r.quoteCurrency }), date: formatAd(r.rateDate, locale) })}
                          onClick={() => run(r.id, () => props.actions.deleteRate({ input: { id: r.id } }), () => t('deleted'))}
                        >
                          {t('delete')}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

      <Sheet open={editing !== null} onOpenChange={next => !next && setEditing(null)}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {editing && (
            <RateForm
              rate={editing === 'new' ? null : editing}
              setup={setup}
              reportingCurrency={settings.reportingCurrency}
              save={props.actions.saveRate}
              onDone={() => {
                setEditing(null);
                done(t('rate_saved'));
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function RateForm(props: { rate: FxRateView | null; setup: FxSetup; reportingCurrency: string; save: OrgAction; onDone: () => void }) {
  const t = useTranslations('FxRates');
  const r = props.rate;
  // A new rate starts on the pair the group most likely needs: its first other currency into the reporting one
  const other = props.setup.currencies.find(code => code !== props.reportingCurrency) ?? '';
  const [values, setValues] = useState(() => ({
    rateDate: r?.rateDate ?? props.setup.today,
    baseCurrency: r?.baseCurrency ?? other,
    quoteCurrency: r?.quoteCurrency ?? props.reportingCurrency,
    rate: r?.rate ?? '',
  }));
  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setValues(v => ({ ...v, [key]: key === 'rate' || key === 'rateDate' ? event.target.value : event.target.value.toUpperCase() }));
  const form = useActionForm(
    SaveFxRateInput,
    input => props.save({ input }),
    () => props.onDone(),
    {
      explain: (field, reason) => ({
        rateDate: t('error_date'),
        baseCurrency: reason === 'reverse_exists' ? t('error_reverse') : t('error_currency'),
        quoteCurrency: reason === 'same' || !reason ? t('error_pair') : t('error_currency'),
        rate: t('error_rate'),
      } as Record<string, string>)[field],
    },
  );
  const err = form.fieldErrors;

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit(values);
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{r ? t('edit_title') : t('add_title')}</SheetTitle>
        <SheetDescription>{t('form_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        <Field id="fx-date" label={t('date')} error={err.rateDate} required>
          <Input id="fx-date" type="date" className="num" value={values.rateDate} onChange={set('rateDate')} aria-required="true" {...describedBy('fx-date', err.rateDate)} />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field id="fx-base" label={t('base')} error={err.baseCurrency} required>
            <Input
              id="fx-base"
              list="fx-form-currencies"
              className="num uppercase"
              maxLength={3}
              value={values.baseCurrency}
              onChange={set('baseCurrency')}
              aria-required="true"
              {...describedBy('fx-base', err.baseCurrency)}
            />
          </Field>
          <Field id="fx-quote" label={t('quote')} error={err.quoteCurrency} required>
            <Input
              id="fx-quote"
              list="fx-form-currencies"
              className="num uppercase"
              maxLength={3}
              value={values.quoteCurrency}
              onChange={set('quoteCurrency')}
              aria-required="true"
              {...describedBy('fx-quote', err.quoteCurrency)}
            />
          </Field>
        </div>
        <datalist id="fx-form-currencies">
          {props.setup.currencies.map(code => <option key={code} value={code} />)}
        </datalist>
        <Field
          id="fx-rate"
          label={t('rate')}
          hint={values.baseCurrency && values.quoteCurrency ? t('rate_hint', { base: values.baseCurrency, quote: values.quoteCurrency }) : t('rate_hint_blank')}
          error={err.rate}
          required
        >
          <Input id="fx-rate" inputMode="decimal" className="num" value={values.rate} onChange={set('rate')} aria-required="true" {...describedBy('fx-rate', err.rate, true)} />
        </Field>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{form.pending ? t('saving') : t('save_rate')}</Button>
      </SheetFooter>
    </form>
  );
}
