'use client';

import type { CbmsOverview } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { formatMoney } from '@/utils/money';
import { formatAd, formatCount, formatInstant } from '@/utils/nepali-date';
import { SaveCbmsLoginInput } from '../model';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;

/**
 * Settings → IRD (CBMS), Nepal only (Unit 11.1): the CBMS login IRD gave the property, how many documents
 * are in CBMS, and the ones that aren't yet, each with why and a "Send again". The login is write-only.
 */
export function CbmsSettings(props: {
  overview: CbmsOverview;
  property: { propertySlug: string; propertyId: string };
  timezone: string;
  currency: string;
  /** Null without invoice.issue: the list shows, the buttons don't. */
  retry: PropertyAction | null;
  saveLogin: PropertyAction;
}) {
  const t = useTranslations('CbmsSettings');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const { overview } = props;
  const [login, setLogin] = useState({ username: '', password: '' });
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [notice, setNotice] = useState('');
  const [retryError, setRetryError] = useState('');
  const [busy, startBusy] = useTransition();
  const [busyRow, setBusyRow] = useState<string | null>(null);
  const form = useActionForm(
    SaveCbmsLoginInput,
    input => props.saveLogin({ ...props.property, input, idempotencyKey: key }),
    (result) => {
      const resent = (result.data as { resent: number }).resent;
      setNotice(resent > 0 ? t('saved_resent', { count: resent }) : t('saved'));
      setKey(crypto.randomUUID());
      setLogin({ username: '', password: '' });
      router.refresh();
    },
    { explain: (_field, reason) => (reason === 'no_encryption' ? t('error_no_encryption') : t('error_required')) },
  );
  const err = form.fieldErrors;
  const savedAt = overview.loginSavedAt ? formatInstant(overview.loginSavedAt, locale, props.timezone) : null;
  const count = (n: number) => formatCount(n, locale);

  const resend = (invoiceId: string | null) => {
    setRetryError('');
    setNotice('');
    setBusyRow(invoiceId ?? 'all');
    startBusy(async () => {
      const result = await props.retry!({ ...props.property, input: { invoiceId }, idempotencyKey: crypto.randomUUID() });
      setBusyRow(null);
      if (result.ok) {
        setNotice(t('resent', { count: (result.data as { resent: number }).resent }));
        router.refresh();
      } else {
        setRetryError(t('resend_failed'));
      }
    });
  };

  return (
    <div className="max-w-4xl space-y-8">
      <section
        aria-labelledby="cbms-login"
        className="max-w-xl rounded-lg border bg-card"
      >
        <div className="border-b px-5 py-4">
          <h2 id="cbms-login" className="text-base font-semibold">{t('login_title')}</h2>
          <p className="mt-1 text-sm text-pretty text-muted-foreground">
            {overview.sellerPan
              ? t.rich('login_description', { pan: overview.sellerPan, num: chunks => (
                  <span className="num">
                    {chunks}
                  </span>
                ) })
              : t('login_description_no_pan')}
          </p>
        </div>
        {!overview.sellerPan && (
          <p role="note" className="border-b px-5 py-3 text-sm">
            {t.rich('no_pan', { link: chunks => (
              <Link
                href={`/dashboard/${props.property.propertySlug}/settings`}
                className="underline underline-offset-4"
              >
                {chunks}
              </Link>
            ) })}
          </p>
        )}
        {!overview.encryptionReady && (
          <p
            role="note"
            className="border-b px-5 py-3 text-sm"
          >
            {t('no_encryption')}
          </p>
        )}
        <form
          noValidate
          className="space-y-5 px-5 py-4"
          onSubmit={(event) => {
            event.preventDefault();
            setNotice('');
            form.submit(login);
          }}
        >
          <Field id="cbms-username" label={t('field_username')} error={err.username}>
            <Input
              id="cbms-username"
              autoComplete="off"
              spellCheck={false}
              placeholder={savedAt ? t('placeholder_saved') : ''}
              value={login.username}
              onChange={event => setLogin(l => ({ ...l, username: event.target.value }))}
              {...describedBy('cbms-username', err.username, false)}
            />
          </Field>
          <Field id="cbms-password" label={t('field_password')} hint={savedAt ? t('login_saved', { date: savedAt }) : t('login_none')} error={err.password}>
            <Input
              id="cbms-password"
              type="password"
              autoComplete="new-password"
              placeholder={savedAt ? t('placeholder_saved') : ''}
              value={login.password}
              onChange={event => setLogin(l => ({ ...l, password: event.target.value }))}
              {...describedBy('cbms-password', err.password, true)}
            />
          </Field>
          <div className="flex items-center gap-3">
            <Button type="submit" pending={form.pending}>{form.pending ? t('saving') : t('save')}</Button>
          </div>
          {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        </form>
      </section>

      <section aria-labelledby="cbms-documents" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="cbms-documents" className="text-base font-semibold">{t('documents_title')}</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              <span className="num">{count(overview.counts.synced)}</span>
              {` ${t('count_synced')} · `}
              <span className="num">{count(overview.counts.pending)}</span>
              {` ${t('count_pending')} · `}
              <span className="num">{count(overview.counts.failed)}</span>
              {` ${t('count_failed')}`}
            </p>
          </div>
          {props.retry && overview.unsynced.length > 0 && (
            <Button type="button" variant="outline" pending={busy && busyRow === 'all'} disabled={busy} onClick={() => resend(null)}>
              {t('resend_all')}
            </Button>
          )}
        </div>
        <p aria-live="polite" className={notice ? 'text-sm' : 'sr-only'}>{notice}</p>
        {retryError && <p role="alert" className="text-sm text-destructive">{retryError}</p>}

        {overview.unsynced.length === 0
          ? (
              <p className="
                rounded-lg border bg-card px-4 py-3 text-sm
                text-muted-foreground
              "
              >
                {overview.counts.synced === 0 ? t('none_yet') : t('all_synced')}
              </p>
            )
          : (
              <div className="overflow-x-auto rounded-lg border bg-card">
                <table className="w-full text-sm">
                  <caption className="sr-only">{t('documents_title')}</caption>
                  <thead className="
                    border-b text-left text-xs text-muted-foreground
                  "
                  >
                    <tr>
                      <th scope="col" className="px-4 py-2 font-medium">{t('col_number')}</th>
                      <th
                        scope="col"
                        className="
                          hidden px-4 py-2 font-medium
                          sm:table-cell
                        "
                      >
                        {t('col_buyer')}
                      </th>
                      <th
                        scope="col"
                        className="
                          hidden px-4 py-2 text-right font-medium
                          md:table-cell
                        "
                      >
                        {t('col_total')}
                      </th>
                      <th scope="col" className="px-4 py-2 font-medium">{t('col_status')}</th>
                      {props.retry && (
                        <th scope="col" className="px-4 py-2">
                          <span className="sr-only">
                            {t('col_actions')}
                          </span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {overview.unsynced.map(doc => (
                      <tr key={doc.invoiceId}>
                        <td className="px-4 py-2 align-top">
                          <span className="num whitespace-nowrap">{doc.number}</span>
                          <span className="
                            block num text-xs text-muted-foreground
                          "
                          >
                            {formatAd(doc.issuedBusinessDate, locale)}
                          </span>
                        </td>
                        <td className="
                          hidden px-4 py-2 align-top
                          sm:table-cell
                        "
                        >
                          <span className="block max-w-48 truncate">{doc.buyerName}</span>
                        </td>
                        <td className="
                          hidden px-4 py-2 text-right align-top
                          md:table-cell
                        "
                        >
                          <span className="num whitespace-nowrap">{formatMoney(BigInt(doc.totalMinor), props.currency, locale)}</span>
                        </td>
                        <td className="px-4 py-2 align-top">
                          <StatusBadge tone={doc.status === 'failed' ? 'danger' : 'info'}>{t(`status_${doc.status}`)}</StatusBadge>
                          <p className="
                            mt-1 max-w-md text-xs text-pretty
                            text-muted-foreground
                          "
                          >
                            {t(`reason_${doc.reason ?? 'queued'}`)}
                          </p>
                          {doc.lastAttemptAt && (
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              {t.rich(doc.lastCode ? 'last_tried_code' : 'last_tried', {
                                date: formatInstant(doc.lastAttemptAt, locale, props.timezone),
                                code: doc.lastCode ?? '',
                                num: chunks => <span className="num">{chunks}</span>,
                              })}
                            </p>
                          )}
                          {props.retry && (
                            // Phones have no actions column: the button sits under its reason
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="
                                mt-2
                                sm:hidden
                              "
                              pending={busy && busyRow === doc.invoiceId}
                              disabled={busy}
                              aria-label={t('resend_one_aria', { number: doc.number })}
                              onClick={() => resend(doc.invoiceId)}
                            >
                              {t('resend_one')}
                            </Button>
                          )}
                        </td>
                        {props.retry && (
                          <td className="
                            hidden px-4 py-2 text-right align-top
                            sm:table-cell
                          "
                          >
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              pending={busy && busyRow === doc.invoiceId}
                              disabled={busy}
                              aria-label={t('resend_one_aria', { number: doc.number })}
                              onClick={() => resend(doc.invoiceId)}
                            >
                              {t('resend_one')}
                            </Button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
        <p className="text-sm text-muted-foreground">
          {t.rich('report_link', { link: chunks => (
            <Link
              href={`/dashboard/${props.property.propertySlug}/reports?report=cbms_unsynced`}
              className="underline underline-offset-4"
            >
              {chunks}
            </Link>
          ) })}
        </p>
      </section>
    </div>
  );
}
