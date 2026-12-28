'use client';

import type { DomainView } from '../domain';
import type { DomainRecord } from '../schema';
import type { Tone } from '@/components/statusTones';
import type { ActionResult } from '@/server/action';
import { useTranslations } from 'next-intl';
import { useEffect, useState, useTransition } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy } from '@/components/form/fieldProps';
import { StatusBadge, StatusDot } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useRouter } from '@/libs/I18nNavigation';
import { formatInstant } from '@/utils/nepali-date';

type PropertyCall = { propertySlug: string; propertyId: string; input: unknown };

export type DomainCalls = {
  add: (call: PropertyCall) => Promise<ActionResult<DomainView>>;
  check: (call: PropertyCall) => Promise<ActionResult<DomainView>>;
  remove: (call: PropertyCall) => Promise<ActionResult<{ removed: string }>>;
};

/** How often the page asks for news while the worker checks a pending domain. */
const REFRESH_MS = 20_000;

const STATUS_TONE: Record<DomainView['status'], Tone> = { pending: 'info', active: 'ok', failed: 'danger' };

/** How long "Copied" stays on a copy button. */
const COPIED_MS = 2_000;

function CopyButton(props: { value: string; label: string }) {
  const t = useTranslations('WebsiteEditor');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) {
      return undefined;
    }
    const timer = window.setTimeout(setCopied, COPIED_MS, false);
    return () => window.clearTimeout(timer);
  }, [copied]);

  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="h-7 shrink-0 px-2 text-xs"
      aria-label={`${t('domain_copy')}: ${props.label}`}
      onClick={async () => {
        await navigator.clipboard.writeText(props.value);
        setCopied(true);
      }}
    >
      <span aria-live="polite">{copied ? t('domain_copied') : t('domain_copy')}</span>
    </Button>
  );
}

/** A DNS name that wraps only after its dots, never inside a label. */
function DnsName(props: { value: string }) {
  const parts = props.value.split('.');
  return (
    <span className="min-w-0 num text-sm wrap-anywhere">
      {parts.map((part, index) => (
        // eslint-disable-next-line react/no-array-index-key -- labels repeat (www.www.example.com); the order is the identity
        <span key={index}>
          {part}
          {index < parts.length - 1 && (
            <>
              .
              <wbr />
            </>
          )}
        </span>
      ))}
    </span>
  );
}

/** Four columns from md up; a stacked block with its own labels below. */
const RECORD_GRID = 'md:grid md:grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,1fr)_8.5rem] md:gap-x-4';

/** One record to set: its type, name and value, each copyable, and what the last check found. */
function RecordItem(props: { record: DomainRecord; found: boolean | null; purpose: 'ownership' | 'routing' }) {
  const t = useTranslations('WebsiteEditor');
  const state = props.found === null
    ? { tone: 'neutral' as const, label: t('domain_record_unchecked') }
    : props.found
      ? { tone: 'ok' as const, label: t(props.purpose === 'ownership' ? 'domain_record_found' : 'domain_record_pointing') }
      : { tone: 'warn' as const, label: t('domain_record_missing') };
  const label = 'text-xs text-muted-foreground md:sr-only';
  return (
    <li className="py-3">
      <dl className={`
        flex flex-col gap-2
        ${RECORD_GRID}
        md:items-start
      `}
      >
        <div className="
          flex items-baseline gap-2
          md:block
        "
        >
          <dt className={label}>{t('domain_col_type')}</dt>
          <dd className="num text-sm font-medium">{props.record.type}</dd>
        </div>
        <div>
          <dt className={label}>{t('domain_col_name')}</dt>
          <dd className="flex items-start justify-between gap-2">
            <DnsName value={props.record.name} />
            <CopyButton value={props.record.name} label={t('domain_col_name')} />
          </dd>
        </div>
        <div>
          <dt className={label}>{t('domain_col_value')}</dt>
          <dd className="flex items-start justify-between gap-2">
            <span className="min-w-0 num text-sm wrap-anywhere">{props.record.value}</span>
            <CopyButton value={props.record.value} label={t('domain_col_value')} />
          </dd>
        </div>
        <div className="
          flex items-baseline gap-2
          md:block
        "
        >
          <dt className={label}>{t('domain_col_found')}</dt>
          <dd className="
            inline-flex items-center gap-1.5 text-sm
            md:pt-0.5
          "
          >
            <StatusDot tone={state.tone} />
            {state.label}
          </dd>
        </div>
      </dl>
    </li>
  );
}

/**
 * Settings → Website → Custom domain (Unit 10.4, FR-22.4): the hotel connects a domain it owns. It adds the
 * name, sets the records shown at its DNS host, and the worker checks them until the site is served there
 * with HTTPS; the page refreshes itself while it waits. Removing the domain sends guests back to the subdomain.
 */
export function DomainPanel(props: {
  domain: DomainView | null;
  /** SITE_DOMAIN and a hosting provider are set: this installation connects domains. */
  available: boolean;
  /** The site's subdomain address, once it has one. */
  subdomain: string | null;
  published: boolean;
  timezone: string;
  locale: 'en' | 'ne';
  propertySlug: string;
  propertyId: string;
  calls: DomainCalls;
}) {
  const t = useTranslations('WebsiteEditor');
  const router = useRouter();
  const [input, setInput] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();
  const { domain } = props;
  const waiting = domain?.status === 'pending';

  // The worker checks on its own schedule; while it does, ask the server for news now and then
  useEffect(() => {
    if (!waiting) {
      return undefined;
    }
    const timer = window.setInterval(() => router.refresh(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [waiting, router]);

  if (!props.available) {
    return <p className="text-sm text-muted-foreground">{t('domain_unavailable')}</p>;
  }

  const call = (value: unknown) => ({ propertySlug: props.propertySlug, propertyId: props.propertyId, input: value });
  const when = (iso: string) => formatInstant(iso, props.locale, props.timezone);
  const failure = (code: string) => code === 'FORBIDDEN' ? t('error_forbidden') : code === 'TENANT_SUSPENDED' ? t('error_suspended') : t('error_generic');

  const add = () => {
    setError(null);
    if (input.trim() === '') {
      setFieldError(t('domain_error_invalid'));
      return;
    }
    start(async () => {
      const result = await props.calls.add(call({ hostname: input }));
      if (!result.ok) {
        const reason = result.error.fieldErrors?.hostname?.[0];
        if (reason === 'invalid' || reason === 'taken' || reason === 'exists') {
          setFieldError(t(`domain_error_${reason}`));
        } else {
          setError(reason === 'unavailable' ? t('domain_unavailable') : failure(result.error.code));
        }
        return;
      }
      setInput('');
      setFieldError(null);
      router.refresh();
    });
  };

  const check = () => {
    setError(null);
    start(async () => {
      const result = await props.calls.check(call({}));
      if (!result.ok) {
        setError(failure(result.error.code));
        return;
      }
      router.refresh();
    });
  };

  const remove = () => {
    setError(null);
    start(async () => {
      const result = await props.calls.remove(call({}));
      if (!result.ok) {
        setError(failure(result.error.code));
        return;
      }
      setConfirming(false);
      router.refresh();
    });
  };

  const alert = error && (
    <p
      role="alert"
      className="
        rounded-md border border-destructive/30 px-3 py-2 text-sm
        text-destructive
      "
    >
      {error}
    </p>
  );

  if (!domain) {
    const id = 'site-domain';
    return (
      <div className="flex flex-col gap-4">
        {alert}
        <Field id={id} label={t('domain_label')} hint={t('domain_hint')} error={fieldError ?? undefined}>
          <div className="flex max-w-xl gap-2">
            <Input
              id={id}
              value={input}
              maxLength={300}
              placeholder="www.yourhotel.com"
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="none"
              inputMode="url"
              className="num"
              {...describedBy(id, fieldError ?? undefined, true)}
              onChange={(event) => {
                setInput(event.target.value);
                setFieldError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  add();
                }
              }}
            />
            <Button type="button" pending={pending} onClick={add}>{t('domain_add')}</Button>
          </div>
        </Field>
        <p className="max-w-prose text-sm text-muted-foreground">
          {props.subdomain ? t('domain_intro_subdomain', { address: props.subdomain }) : t('domain_intro')}
        </p>
      </div>
    );
  }

  const status = domain.status === 'active'
    ? t('domain_status_active')
    : domain.status === 'failed' ? t('domain_status_failed') : t('domain_status_pending');

  return (
    <div className="flex flex-col gap-5">
      {alert}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="num text-base font-medium break-all">{domain.hostname}</span>
        <StatusBadge tone={STATUS_TONE[domain.status]}>{status}</StatusBadge>
      </div>

      <div className="
        flex max-w-prose flex-col gap-1 text-sm text-muted-foreground
      "
      >
        {domain.status === 'active' && (
          <>
            <p>{t('domain_active_body')}</p>
            {domain.verifiedAt && (
              <p>
                {t.rich('domain_connected_at', { date: when(domain.verifiedAt), d: chunks => (
                  <span className="num">
                    {chunks}
                  </span>
                ) })}
              </p>
            )}
            {!props.published && <p>{t('domain_active_unpublished')}</p>}
          </>
        )}
        {domain.status === 'pending' && (
          <>
            <p>{t('domain_pending_body')}</p>
            <p>
              {domain.lastCheckedAt
                ? t.rich('domain_checked_at', { date: when(domain.lastCheckedAt), until: when(domain.checkDeadline), d: chunks => (
                    <span className="num">
                      {chunks}
                    </span>
                  ) })
                : t('domain_not_checked')}
            </p>
          </>
        )}
        {domain.status === 'failed' && domain.failureReason && (
          <p className="text-foreground">
            {t(`domain_failed_${domain.failureReason}`)}
          </p>
        )}
      </div>

      {domain.status !== 'active' && (
        <section
          aria-labelledby="domain-records"
          className="flex flex-col gap-2"
        >
          <h3 id="domain-records" className="text-sm font-medium">{t('domain_records_title')}</h3>
          <p className="max-w-prose text-sm text-muted-foreground">{t('domain_records_hint')}</p>
          <div className="rounded-lg border bg-card px-4">
            {/* The column heads, for sighted readers from md up; each record carries its own labels */}
            <div
              aria-hidden="true"
              className={`
                hidden border-b py-2 text-xs font-medium text-muted-foreground
                ${RECORD_GRID}
              `}
            >
              <span>{t('domain_col_type')}</span>
              <span>{t('domain_col_name')}</span>
              <span>{t('domain_col_value')}</span>
              <span>{t('domain_col_found')}</span>
            </div>
            <ul className="divide-y">
              <RecordItem record={domain.ownership} found={domain.ownershipOk} purpose="ownership" />
              {domain.routing.map(record => (
                <RecordItem key={`${record.type}:${record.name}:${record.value}`} record={record} found={domain.routingOk} purpose="routing" />
              ))}
            </ul>
          </div>
        </section>
      )}

      <div className="flex flex-wrap items-center gap-3 border-t pt-4">
        {domain.status !== 'active' && (
          <Button type="button" variant="outline" pending={pending && !confirming} disabled={pending} onClick={check}>{t('domain_check')}</Button>
        )}
        {confirming
          ? (
              <div
                role="group"
                aria-labelledby="domain-remove-question"
                className="flex flex-wrap items-center gap-3"
              >
                <p id="domain-remove-question" className="text-sm">
                  {domain.status === 'active' ? t('domain_remove_question_active', { address: props.subdomain ?? '' }) : t('domain_remove_question')}
                </p>
                <Button type="button" variant="destructive" size="sm" pending={pending} onClick={remove}>{t('domain_remove_confirm')}</Button>
                <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => setConfirming(false)}>{t('domain_remove_keep')}</Button>
              </div>
            )
          : (
              <Button type="button" variant="ghost" disabled={pending} onClick={() => setConfirming(true)}>{t('domain_remove')}</Button>
            )}
      </div>
    </div>
  );
}
