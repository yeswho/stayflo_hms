'use client';

import type { ChannelConnectionView, ChannelMappingChoices, ChannelMappingView, SyncLogRow } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatInstant } from '@/utils/nepali-date';
import { ConnectChannelInput, mappingSummary } from '../model';
import { MappingForm } from './ChannelMapping';
import { SyncLog } from './SyncLog';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type Provider = 'channex' | 'fake';
type Status = ChannelConnectionView['status'];

/** Colour carries meaning only: working, needs a look, broken. */
const DOT: Record<Status, string> = {
  draft: 'bg-muted-foreground',
  active: 'bg-signal-ok',
  paused: 'bg-signal-warn',
  error: 'bg-signal-danger',
  disconnected: 'bg-muted-foreground',
};

/** Reasons the server or the partner give, each with its own message; anything else reads as "unreachable". */
const REASONS = ['unauthorized', 'not_found', 'rate_limited', 'rejected', 'unavailable', 'no_key', 'currency_mismatch', 'required', 'no_encryption', 'test_only'] as const;
const reasonKey = (reason: string | null | undefined) =>
  `reason_${(REASONS as readonly string[]).includes(reason ?? '') ? reason as (typeof REASONS)[number] : 'unavailable'}` as const;

const control = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

/**
 * Settings → Channels (Unit 9.1, ADR-030): the property's connection to the channel manager that carries
 * its rooms to the OTAs. Connect or change it in a side sheet (checked with the partner before it is
 * saved), check it again, or disconnect it. Mapping and syncing follow in Units 9.2–9.3.
 */
export function ChannelSettings(props: {
  connections: ChannelConnectionView[];
  property: { propertySlug: string; propertyId: string };
  timezone: string;
  encryptionReady: boolean;
  /** Offer the fake channel (development and tests only). */
  allowFake: boolean;
  connect: PropertyAction;
  test: PropertyAction;
  disconnect: PropertyAction;
  /** Each connection's catalogue and mapping, by connection ID, and the property's room types and plans. */
  mappings: Record<string, ChannelMappingView>;
  choices: ChannelMappingChoices;
  refreshCatalog: PropertyAction;
  saveMapping: PropertyAction;
  setStatus: PropertyAction;
  resync: PropertyAction;
  /** Each connection's latest pushes, by connection ID (Unit 9.5). */
  logs: Record<string, SyncLogRow[]>;
  /** Places a booking on the fake channel; offered with the fake channel only (Unit 9.5). */
  simulate?: PropertyAction;
}) {
  const t = useTranslations('Channels');
  const [logOf, setLogOf] = useState<{ connection: ChannelConnectionView; errorsOnly: boolean } | null>(null);
  const [mappingOf, setMappingOf] = useState<ChannelConnectionView | null>(null);
  const [editing, setEditing] = useState<{ provider: Provider; connection: ChannelConnectionView | null } | null>(null);
  const [removing, setRemoving] = useState<ChannelConnectionView | null>(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const providers: Provider[] = props.allowFake ? ['channex', 'fake'] : ['channex'];
  const missing = providers.filter(provider => !props.connections.some(c => c.provider === provider));
  const close = () => {
    setEditing(null);
    setRemoving(null);
    setMappingOf(null);
    setLogOf(null);
    setKey(crypto.randomUUID());
  };

  return (
    <div className="max-w-3xl space-y-6">
      {!props.encryptionReady && (
        <p
          role="note"
          className="rounded-md border bg-card px-4 py-3 text-sm"
        >
          {t('no_encryption')}
        </p>
      )}

      {props.connections.length === 0 && (
        <section className="rounded-md border bg-card px-5 py-6">
          <h2 className="font-medium">{t('empty_title')}</h2>
          <p className="
            mt-1 max-w-prose text-sm text-pretty text-muted-foreground
          "
          >
            {t('empty_body')}
          </p>
        </section>
      )}

      {props.connections.map(connection => (
        <ConnectionCard
          key={connection.id}
          connection={connection}
          property={props.property}
          timezone={props.timezone}
          test={props.test}
          setStatus={props.setStatus}
          resync={props.resync}
          simulate={connection.provider === 'fake' ? props.simulate : undefined}
          onLog={errorsOnly => setLogOf({ connection, errorsOnly })}
          mapping={props.mappings[connection.id]}
          onMap={() => setMappingOf(connection)}
          onEdit={() => setEditing({ provider: connection.provider, connection })}
          onDisconnect={() => setRemoving(connection)}
        />
      ))}

      {missing.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {missing.map(provider => (
            <Button key={provider} variant={provider === 'channex' ? 'default' : 'outline'} onClick={() => setEditing({ provider, connection: null })}>
              {t('connect', { provider: t(`provider_${provider}`) })}
            </Button>
          ))}
        </div>
      )}

      <Sheet open={editing !== null} onOpenChange={open => !open && close()}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {editing && (
            <ConnectForm
              provider={editing.provider}
              connection={editing.connection}
              property={props.property}
              connect={props.connect}
              submissionKey={key}
              onDone={close}
            />
          )}
        </SheetContent>
      </Sheet>

      <Sheet open={mappingOf !== null} onOpenChange={open => !open && close()}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-3xl
        "
        >
          {mappingOf && props.mappings[mappingOf.id] && (
            <MappingForm
              key={props.mappings[mappingOf.id]!.catalogFetchedAt ?? 'unread'}
              connectionId={mappingOf.id}
              providerName={t(`provider_${mappingOf.provider}`)}
              mapping={props.mappings[mappingOf.id]!}
              choices={props.choices}
              property={props.property}
              timezone={props.timezone}
              refresh={props.refreshCatalog}
              save={props.saveMapping}
              submissionKey={key}
              onDone={close}
            />
          )}
        </SheetContent>
      </Sheet>

      <Sheet open={logOf !== null} onOpenChange={open => !open && close()}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-2xl
        "
        >
          {logOf && (
            <SyncLog
              key={`${logOf.connection.id}:${logOf.errorsOnly}`}
              providerName={t(`provider_${logOf.connection.provider}`)}
              rows={props.logs[logOf.connection.id] ?? []}
              timezone={props.timezone}
              errorsOnly={logOf.errorsOnly}
            />
          )}
        </SheetContent>
      </Sheet>

      <Sheet open={removing !== null} onOpenChange={open => !open && close()}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {removing && (
            <DisconnectForm connection={removing} property={props.property} disconnect={props.disconnect} submissionKey={key} onDone={close} />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function ConnectionCard(props: {
  connection: ChannelConnectionView;
  property: { propertySlug: string; propertyId: string };
  timezone: string;
  test: PropertyAction;
  setStatus: PropertyAction;
  resync: PropertyAction;
  simulate?: PropertyAction;
  onLog: (errorsOnly: boolean) => void;
  mapping: ChannelMappingView | undefined;
  onMap: () => void;
  onEdit: () => void;
  onDisconnect: () => void;
}) {
  const t = useTranslations('Channels');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<string | null>(null);
  const { connection } = props;
  const when = (iso: string | null) => (iso ? formatInstant(iso, locale, props.timezone) : null);
  const headingId = `channel-${connection.id}`;
  const summary = props.mapping ? mappingSummary(props.mapping) : null;
  const syncing = connection.status === 'active' || connection.status === 'error';
  const [switching, startSwitch] = useTransition();
  const switchSync = () => {
    setResult(null);
    startSwitch(async () => {
      const response = await props.setStatus({ ...props.property, input: { connectionId: connection.id, status: syncing ? 'paused' : 'active' }, idempotencyKey: crypto.randomUUID() });
      if (!response.ok) {
        const reason = response.error.fieldErrors?.status?.[0];
        setResult(reason === 'needs_mapping' ? t('status_needs_mapping') : reason === 'check_first' ? t('status_check_first') : t('status_failed'));
        return;
      }
      router.refresh();
    });
  };
  const [resyncing, startResync] = useTransition();
  const resyncAll = () => {
    setResult(null);
    startResync(async () => {
      const response = await props.resync({ ...props.property, input: { connectionId: connection.id }, idempotencyKey: crypto.randomUUID() });
      setResult(response.ok ? t('resync_queued') : t('status_failed'));
      router.refresh();
    });
  };
  const [simulating, startSimulate] = useTransition();
  const simulate = props.simulate;
  const simulateBooking = simulate && (() => {
    setResult(null);
    startSimulate(async () => {
      const response = await simulate({ ...props.property, input: { connectionId: connection.id }, idempotencyKey: crypto.randomUUID() });
      if (!response.ok) {
        setResult(response.error.fieldErrors?.connectionId?.[0] === 'needs_mapping' ? t('simulate_needs_mapping') : t('status_failed'));
        return;
      }
      setResult(t('simulate_sent', { code: (response.data as { otaCode: string }).otaCode }));
      router.refresh();
    });
  });
  const { health } = connection;
  const sync = connection.lastSync;
  // Items the channel refused set `rejected`; the last push explains it, not the last check
  const pushRefused = connection.lastError === 'rejected' && (sync?.rejected ?? 0) > 0;
  const nextStep = !summary?.read || summary.mapped === 0
    ? t('next_step_mapping')
    : connection.status === 'draft' || connection.status === 'paused' ? t('next_step_start') : null;

  const runTest = () => {
    setResult(null);
    startTransition(async () => {
      const response = await props.test({ ...props.property, input: { connectionId: connection.id } });
      if (!response.ok) {
        setResult(t('test_failed_generic'));
        return;
      }
      const data = response.data as { ok: boolean; reason?: string };
      setResult(data.ok ? t('test_ok') : t('test_failed', { reason: t(reasonKey(data.reason)) }));
      router.refresh();
    });
  };

  return (
    <section aria-labelledby={headingId} className="rounded-md border bg-card">
      <div className="
        flex flex-wrap items-start justify-between gap-3 border-b px-5 py-4
      "
      >
        <div>
          <h2 id={headingId} className="font-medium">{t(`provider_${connection.provider}`)}</h2>
          <p className="mt-1 flex items-center gap-2 text-sm">
            <span aria-hidden="true" className={cn('size-2 rounded-full', DOT[connection.status])} />
            {t(`status_${connection.status}`)}
            <span className="text-muted-foreground">·</span>
            <span className="text-muted-foreground">{connection.testMode ? t('mode_test') : t('mode_live')}</span>
          </p>
          {health.errorSince && (
            <p className="mt-0.5 text-xs text-destructive">
              {t.rich('failing_since', { date: when(health.errorSince)!, n: chunks => (
                <span className="num">
                  {chunks}
                </span>
              ) })}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant={syncing || !summary?.mapped ? 'outline' : 'default'} size="sm" pending={switching} onClick={switchSync}>
            {syncing ? t('pause') : t('start')}
          </Button>
          <Button variant="outline" size="sm" onClick={props.onMap}>{t('map')}</Button>
          <Button variant="outline" size="sm" pending={pending} onClick={runTest}>
            {pending ? t('testing') : t('test')}
          </Button>
          <Button variant="outline" size="sm" onClick={props.onEdit}>{t('edit')}</Button>
          {simulateBooking && (
            <Button variant="outline" size="sm" pending={simulating} onClick={simulateBooking}>{t('simulate')}</Button>
          )}
          <Button variant="ghost" size="sm" onClick={props.onDisconnect}>{t('disconnect')}</Button>
        </div>
      </div>
      <dl className="
        grid gap-x-6 gap-y-3 px-5 py-4 text-sm
        sm:grid-cols-2
      "
      >
        <div>
          <dt className="text-muted-foreground">{t('partner_property')}</dt>
          <dd>
            {connection.partnerPropertyName ?? '—'}
            <span className="block num text-xs text-muted-foreground">{connection.partnerPropertyId}</span>
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{t('last_check')}</dt>
          <dd>
            <span className="num">{when(connection.lastCheckedAt) ?? '—'}</span>
            {connection.lastError && !pushRefused && (
              <span className="block text-xs text-destructive">{t(reasonKey(connection.lastError))}</span>
            )}
          </dd>
        </div>
        {connection.provider !== 'fake' && (
          <div>
            <dt className="text-muted-foreground">{t('api_key')}</dt>
            <dd>
              {connection.keySavedAt
                ? t.rich('key_saved', { date: when(connection.keySavedAt)!, n: chunks => (
                    <span className="num">
                      {chunks}
                    </span>
                  ) })
                : '—'}
            </dd>
          </div>
        )}
        <div>
          <dt className="text-muted-foreground">{t('rooms_and_rates')}</dt>
          <dd>
            {summary?.read
              ? t.rich('mapped_count', { mapped: summary.mapped, total: summary.total, n: chunks => (
                  <span className="num">
                    {chunks}
                  </span>
                ) })
              : t('catalog_unread')}
            {summary && summary.broken > 0 && (
              <span className="block text-xs text-destructive">
                {t('broken_count', { count: summary.broken })}
              </span>
            )}
          </dd>
        </div>
        {connection.status !== 'draft' && (
          <div className="sm:col-span-2">
            <dt className="
              flex items-center justify-between gap-3 text-muted-foreground
            "
            >
              {t('last_sync')}
              <span className="flex items-center gap-4">
                <Button
                  variant="link"
                  size="sm"
                  className="
                    h-auto p-0 underline decoration-border underline-offset-4
                    hover:decoration-current
                  "
                  onClick={() => props.onLog(false)}
                >
                  {t('sync_log')}
                </Button>
                <Button
                  variant="link"
                  size="sm"
                  className="
                    h-auto p-0 underline decoration-border underline-offset-4
                    hover:decoration-current
                  "
                  pending={resyncing}
                  onClick={resyncAll}
                >
                  {t('resync')}
                </Button>
              </span>
            </dt>
            <dd>
              {sync
                ? t.rich('last_sync_value', { date: when(sync.at)!, items: sync.items, n: chunks => (
                    <span className="num">
                      {chunks}
                    </span>
                  ) })
                : t('last_sync_none')}
              {connection.waiting > 0 && (
                <span className="block text-xs text-muted-foreground">
                  {t('waiting', { count: connection.waiting })}
                </span>
              )}
              {sync?.error && <span className="block text-xs text-destructive">{t(reasonKey(sync.error))}</span>}
              {sync && sync.rejected > 0 && (
                <span className="block text-xs text-destructive">
                  {t('rejected_count', { count: sync.rejected })}
                  {sync.rejections.map(r => (
                    <span
                      key={`${r.code}|${r.date}`}
                      className="block text-muted-foreground"
                    >
                      <span className="num">{`${r.code} · ${r.date}`}</span>
                      {` — ${r.reason}`}
                    </span>
                  ))}
                </span>
              )}
            </dd>
          </div>
        )}
        {connection.status !== 'draft' && (
          <div className="sm:col-span-2">
            <dt className="text-muted-foreground">{t('health')}</dt>
            <dd>
              <ul className="
                grid gap-x-6 gap-y-1
                sm:grid-cols-2
              "
              >
                <li>
                  {health.lastPushOkAt
                    ? t.rich('health_push', { date: when(health.lastPushOkAt)!, n: chunks => (
                        <span className="num">
                          {chunks}
                        </span>
                      ) })
                    : <span className="text-muted-foreground">{t('health_push_none')}</span>}
                </li>
                <li>
                  {health.lastPullAt
                    ? t.rich('health_pull', { date: when(health.lastPullAt)!, n: chunks => (
                        <span className="num">
                          {chunks}
                        </span>
                      ) })
                    : <span className="text-muted-foreground">{t('health_pull_none')}</span>}
                </li>
                <li>
                  {health.rejectedDay + health.failedDay > 0
                    ? (
                        <Button
                          variant="link"
                          size="sm"
                          className="
                            h-auto p-0 text-destructive underline
                            decoration-destructive/40 underline-offset-4
                            hover:decoration-current
                          "
                          onClick={() => props.onLog(true)}
                        >
                          {t('health_refused', { items: health.rejectedDay, pushes: health.failedDay })}
                        </Button>
                      )
                    : <span className="text-muted-foreground">{t('health_refused_none')}</span>}
                </li>
                <li>
                  {health.attention > 0
                    ? (
                        <Link
                          href={`/dashboard/${props.property.propertySlug}/channel-bookings`}
                          className="
                            text-destructive underline decoration-destructive/40
                            underline-offset-4
                            hover:decoration-current
                            focus-visible:outline-2
                            focus-visible:outline-offset-2
                            focus-visible:outline-ring
                          "
                        >
                          {t('health_attention', { count: health.attention })}
                        </Link>
                      )
                    : <span className="text-muted-foreground">{t('health_attention_none')}</span>}
                </li>
              </ul>
            </dd>
          </div>
        )}
        {nextStep && (
          <div>
            <dt className="text-muted-foreground">{t('next_step')}</dt>
            <dd className="text-pretty">{nextStep}</dd>
          </div>
        )}
      </dl>
      <p
        role="status"
        className="
          px-5 pb-4 text-sm text-muted-foreground
          empty:hidden
        "
      >
        {result}
      </p>
    </section>
  );
}

function ConnectForm(props: {
  provider: Provider;
  connection: ChannelConnectionView | null;
  property: { propertySlug: string; propertyId: string };
  connect: PropertyAction;
  submissionKey: string;
  onDone: () => void;
}) {
  const t = useTranslations('Channels');
  const router = useRouter();
  const name = t(`provider_${props.provider}`);
  const fake = props.provider === 'fake';
  const [values, setValues] = useState({
    testMode: props.connection?.testMode ?? true,
    partnerPropertyId: props.connection?.partnerPropertyId ?? '',
    apiKey: '',
  });
  const form = useActionForm(
    ConnectChannelInput,
    input => props.connect({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => {
      props.onDone();
      router.refresh();
    },
    { explain: (field, reason) => (reason ? t(reasonKey(reason)) : t(`invalid_${field === 'apiKey' ? 'api_key' : 'partner_property'}`)) },
  );
  const err = form.fieldErrors;
  const keySaved = Boolean(props.connection?.keySavedAt);

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ provider: props.provider, ...values, testMode: fake ? true : values.testMode, apiKey: fake ? '' : values.apiKey });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{props.connection ? t('edit_title', { provider: name }) : t('connect_title', { provider: name })}</SheetTitle>
        <SheetDescription>{t(`connect_description_${props.provider}`)}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-5 px-5 py-4">
        <Field id="ch-property" label={t('partner_property_id')} hint={t(`partner_property_id_hint_${props.provider}`)} error={err.partnerPropertyId}>
          <Input
            id="ch-property"
            autoComplete="off"
            spellCheck={false}
            className="num"
            value={values.partnerPropertyId}
            onChange={event => setValues(v => ({ ...v, partnerPropertyId: event.target.value }))}
            {...describedBy('ch-property', err.partnerPropertyId, true)}
          />
        </Field>

        {!fake && (
          <>
            <Field id="ch-key" label={t('api_key')} hint={keySaved ? t('api_key_keep') : t('api_key_hint')} error={err.apiKey}>
              <Input
                id="ch-key"
                type="password"
                autoComplete="off"
                spellCheck={false}
                className="num"
                placeholder={keySaved ? t('api_key_placeholder_saved') : ''}
                value={values.apiKey}
                onChange={event => setValues(v => ({ ...v, apiKey: event.target.value }))}
                {...describedBy('ch-key', err.apiKey, true)}
              />
            </Field>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">{t('mode')}</legend>
              {([true, false] as const).map(test => (
                <label
                  key={String(test)}
                  className="flex items-start gap-2 text-sm"
                >
                  <input
                    type="radio"
                    name="ch-mode"
                    className={cn('mt-0.5', control)}
                    checked={values.testMode === test}
                    onChange={() => setValues(v => ({ ...v, testMode: test }))}
                  />
                  <span>
                    {test ? t('mode_test') : t('mode_live')}
                    <span className="block text-xs text-muted-foreground">{test ? t('mode_test_hint') : t('mode_live_hint')}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          </>
        )}
        {err.provider && <p role="alert" className="text-sm text-destructive">{err.provider}</p>}
        {err.testMode && <p role="alert" className="text-sm text-destructive">{err.testMode}</p>}
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{form.pending ? t('checking') : t('save_and_check')}</Button>
      </SheetFooter>
    </form>
  );
}

function DisconnectForm(props: {
  connection: ChannelConnectionView;
  property: { propertySlug: string; propertyId: string };
  disconnect: PropertyAction;
  submissionKey: string;
  onDone: () => void;
}) {
  const t = useTranslations('Channels');
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);
  const name = t(`provider_${props.connection.provider}`);

  return (
    <form
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        setFailed(false);
        startTransition(async () => {
          const result = await props.disconnect({ ...props.property, input: { connectionId: props.connection.id }, idempotencyKey: props.submissionKey });
          if (!result.ok) {
            setFailed(true);
            return;
          }
          props.onDone();
          router.refresh();
        });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('disconnect_title', { provider: name })}</SheetTitle>
        <SheetDescription>{t('disconnect_body')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1" />
      <SheetFooter className="border-t px-5 py-4">
        {failed && <p role="alert" className="text-sm text-destructive">{t('disconnect_failed')}</p>}
        <Button type="submit" variant="destructive" pending={pending}>{t('disconnect_confirm')}</Button>
      </SheetFooter>
    </form>
  );
}
