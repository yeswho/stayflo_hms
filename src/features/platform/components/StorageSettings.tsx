'use client';

import type { ProbeResult, StorageProviderName, StorageSettingsView, StorageTargetView } from '../storageModel';
import type { ExplainField } from '@/components/form/useActionForm';
import type { ActionResult } from '@/server/action';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass, textareaClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { PageHeader } from '@/components/PageHeader';
import { StatusBadge, StatusDot } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { backblazeRegion, SaveStorageTargetInput, STORAGE_PRESETS, STORAGE_PROVIDERS } from '../storageModel';
import { utc } from './queueWords';

type Call = (call: { input: unknown }) => Promise<ActionResult<unknown>>;
export type StorageActions = {
  save: Call;
  test: (call: { input: unknown }) => Promise<ActionResult<ProbeResult>>;
  activate: Call;
  cors: Call;
  remove: Call;
};

type SheetState = { kind: 'target'; target: StorageTargetView | null } | { kind: 'cors'; target: StorageTargetView } | null;

/**
 * /admin/settings/storage (ADR-027): the buckets files can go to, which one new files use, and each one's
 * last connection test. Superadmins add, test, activate and remove targets and set bucket CORS; support reads.
 */
export function StorageSettings(props: { view: StorageSettingsView; actions: StorageActions | null }) {
  const t = useTranslations('AdminStorage');
  const router = useRouter();
  const [sheet, setSheet] = useState<SheetState>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [probe, setProbe] = useState<{ id: string; result: ProbeResult } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [busy, startBusy] = useTransition();
  const { view, actions } = props;
  const activeId = view.targets.find(target => target.active)?.id ?? 'env';
  const uploadsOff = activeId === 'env' && !view.env.configured;
  const ready = view.targets.find(target => !target.active && target.lastTest?.ok === true);

  const reason = (result: Extract<ActionResult<unknown>, { ok: false }>) => {
    const field = result.error.fieldErrors ?? {};
    if (result.error.code === 'FORBIDDEN') {
      return t('error_forbidden');
    }
    if (field.id?.[0] === 'untested') {
      return t('error_untested');
    }
    if (field.id?.[0] === 'active') {
      return t('error_delete_active');
    }
    if (field.id?.[0] === 'in_use') {
      return t('error_delete_in_use', { count: Number(field.id[1] ?? 0) });
    }
    if (field.secretAccessKey?.[0] === 'unreadable') {
      return t('error_unreadable');
    }
    if (field.origins?.[0] === 'refused') {
      return t('error_cors', { message: result.error.message });
    }
    return t('error_generic');
  };

  const run = (work: () => Promise<ActionResult<unknown>>, done: (data: unknown) => string) => {
    setNotice(null);
    setError(null);
    startBusy(async () => {
      const result = await work();
      if (result.ok) {
        setNotice(done(result.data));
        router.refresh();
      } else {
        setError(reason(result));
      }
    });
  };

  const test = (target: StorageTargetView) => {
    if (!actions) {
      return;
    }
    setProbe(null);
    run(async () => {
      const result = await actions.test({ input: { id: target.id } });
      if (result.ok) {
        setProbe({ id: target.id, result: result.data });
      }
      return result;
    }, data => ((data as ProbeResult).ok ? t('test_passed', { label: target.label }) : t('test_failed', { label: target.label })));
  };

  const done = (message: string) => {
    setSheet(null);
    setNotice(message);
    setError(null);
    router.refresh();
  };

  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('description')}
        actions={actions && (
          <Button type="button" size="sm" onClick={() => setSheet({ kind: 'target', target: null })} disabled={!view.keyring}>
            <Plus aria-hidden="true" />
            {t('add')}
          </Button>
        )}
      />

      {!view.keyring && (
        <p
          role="note"
          className="
            mb-4 rounded-md border border-signal-danger/40 bg-signal-danger/10
            px-4 py-3 text-sm
          "
        >
          <span className="font-medium">{t('keyring_missing')}</span>
          {' '}
          <span className="text-muted-foreground">{t('keyring_missing_fix')}</span>
        </p>
      )}

      {uploadsOff && view.keyring && (
        <p
          role="note"
          className="
            mb-4 rounded-md border border-signal-danger/40 bg-signal-danger/10
            px-4 py-3 text-sm
          "
        >
          <span className="font-medium">{t('none_active')}</span>
          {' '}
          <span className="text-muted-foreground">{ready ? t('none_active_ready', { label: ready.label }) : t('none_active_fix')}</span>
        </p>
      )}

      <p aria-live="polite" className={notice ? 'mb-3 text-sm' : 'sr-only'}>{notice}</p>
      {error && <p role="alert" className="mb-3 text-sm text-destructive">{error}</p>}

      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-3xl text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="text-left">
              <th scope="col" className="px-3 py-2 font-medium">{t('col_target')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('col_bucket')}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">{t('col_files')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('col_test')}</th>
              {actions && (
                <th
                  scope="col"
                  className="px-3 py-2 text-right font-medium"
                >
                  <span className="sr-only">
                    {t('col_actions')}
                  </span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {view.targets.map(target => (
              <tr key={target.id} className="border-t align-top">
                <th scope="row" className="px-3 py-2 text-left font-normal">
                  <span className="font-medium">{target.label}</span>
                  {target.active && <StatusBadge tone="ok" className="ml-2">{t('active')}</StatusBadge>}
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    <span className="num">{target.id}</span>
                    {' · '}
                    {t(`provider_${target.provider}`)}
                  </span>
                </th>
                <td className="px-3 py-2">
                  <span className="num">{target.bucket}</span>
                  <span
                    className="
                      mt-0.5 block max-w-64 truncate num text-xs
                      text-muted-foreground
                    "
                    title={target.endpoint ?? undefined}
                  >
                    {target.endpoint ?? t('aws_region', { region: target.region })}
                  </span>
                </td>
                <td className={cn('px-3 py-2 text-right num', target.files === 0 && `
                  text-muted-foreground
                `)}
                >
                  {target.files}
                </td>
                <td className="px-3 py-2">
                  {!target.secretReadable
                    ? (
                        <span className="
                          flex items-center gap-2 text-signal-danger
                        "
                        >
                          <StatusDot tone="danger" />
                          {t('secret_unreadable')}
                        </span>
                      )
                    : target.lastTest
                      ? (
                          <span className="flex items-start gap-2">
                            <StatusDot
                              tone={target.lastTest.ok ? 'ok' : 'danger'}
                              className="mt-1.5"
                            />
                            <span>
                              {target.lastTest.ok ? t('test_ok') : t('test_failed_short')}
                              <span className="
                                block num text-xs text-muted-foreground
                              "
                              >
                                {utc(target.lastTest.at)}
                              </span>
                              {target.lastTest.error && (
                                <span className="
                                  block max-w-xs num text-xs break-all
                                  text-signal-danger
                                "
                                >
                                  {target.lastTest.error}
                                </span>
                              )}
                            </span>
                          </span>
                        )
                      : (
                          <span className="
                            flex items-center gap-2 text-muted-foreground
                          "
                          >
                            <StatusDot tone="neutral" />
                            {t('test_never')}
                          </span>
                        )}
                  {probe?.id === target.id && <ProbeSteps result={probe.result} />}
                </td>
                {actions && (
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1.5 whitespace-nowrap">
                      <Button type="button" size="sm" variant="outline" pending={busy} onClick={() => test(target)}>{t('test')}</Button>
                      {!target.active && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          pending={busy}
                          disabled={target.lastTest?.ok !== true}
                          title={target.lastTest?.ok !== true ? t('activate_needs_test') : undefined}
                          onClick={() => run(() => actions.activate({ input: { id: target.id } }), () => t('activated', { label: target.label }))}
                        >
                          {t('activate')}
                        </Button>
                      )}
                      <Button type="button" size="sm" variant="ghost" onClick={() => setSheet({ kind: 'cors', target })}>{t('cors')}</Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setSheet({ kind: 'target', target })}>{t('edit')}</Button>
                      {!target.active && target.files === 0 && (
                        confirmDelete === target.id
                          ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="destructive"
                                pending={busy}
                                autoFocus
                                onBlur={() => setConfirmDelete(null)}
                                onClick={() => run(() => actions.remove({ input: { id: target.id } }), () => t('deleted', { label: target.label }))}
                              >
                                {t('delete_confirm')}
                              </Button>
                            )
                          : <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmDelete(target.id)}>{t('delete')}</Button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
            <tr className="border-t align-top">
              <th scope="row" className="px-3 py-2 text-left font-normal">
                <span className="font-medium">{t('env_label')}</span>
                {activeId === 'env' && view.env.configured && (
                  <StatusBadge
                    tone="ok"
                    className="ml-2"
                  >
                    {t('active')}
                  </StatusBadge>
                )}
                <span className="mt-0.5 block text-xs text-muted-foreground">{t('env_hint')}</span>
              </th>
              <td className="px-3 py-2">
                {view.env.configured
                  ? (
                      <>
                        <span className="num">{view.env.bucket}</span>
                        <span
                          className="
                            mt-0.5 block max-w-64 truncate num text-xs
                            text-muted-foreground
                          "
                          title={view.env.endpoint ?? undefined}
                        >
                          {view.env.endpoint}
                        </span>
                      </>
                    )
                  : <span className="text-muted-foreground">{t('env_not_set')}</span>}
              </td>
              <td className={cn('px-3 py-2 text-right num', view.env.files === 0 && `
                text-muted-foreground
              `)}
              >
                {view.env.files}
              </td>
              <td className="px-3 py-2 text-muted-foreground">—</td>
              {actions && (
                <td className="px-3 py-2">
                  <div className="flex justify-end">
                    {activeId !== 'env' && (
                      <Button type="button" size="sm" variant="outline" pending={busy} onClick={() => run(() => actions.activate({ input: { id: 'env' } }), () => (view.env.configured ? t('activated_env') : t('activated_none')))}>
                        {view.env.configured ? t('activate') : t('switch_off')}
                      </Button>
                    )}
                  </div>
                </td>
              )}
            </tr>
          </tbody>
        </table>
      </div>
      <p className="mt-2 max-w-prose text-xs text-muted-foreground">{t('files_hint')}</p>

      {actions && (
        <Sheet open={sheet !== null} onOpenChange={open => !open && setSheet(null)}>
          <SheetContent className="
            w-full gap-0 overflow-y-auto
            sm:max-w-md
          "
          >
            {sheet?.kind === 'target' && <TargetForm target={sheet.target} save={actions.save} onDone={done} />}
            {sheet?.kind === 'cors' && <CorsForm target={sheet.target} origin={view.origin} cors={actions.cors} onDone={done} />}
          </SheetContent>
        </Sheet>
      )}
    </>
  );
}

function ProbeSteps(props: { result: ProbeResult }) {
  const t = useTranslations('AdminStorage');
  return (
    <ul aria-label={t('probe_label')} className="mt-2 space-y-0.5 text-xs">
      {props.result.steps.map(step => (
        <li key={step.step} className="flex items-start gap-2">
          <StatusDot tone={step.ok ? 'ok' : 'danger'} className="mt-1" />
          <span>
            {t(`step_${step.step}`)}
            {step.error && (
              <span className="block max-w-xs num break-all text-signal-danger">
                {step.error}
              </span>
            )}
          </span>
        </li>
      ))}
    </ul>
  );
}

function useExplain(): ExplainField {
  const t = useTranslations('AdminStorage');
  return (_field, reason) => {
    switch (reason) {
      case 'id_format': return t('error_id_format');
      case 'id_reserved': return t('error_id_reserved');
      case 'taken': return t('error_id_taken');
      case 'bucket_format': return t('error_bucket_format');
      case 'backblaze_endpoint': return t('error_backblaze_endpoint');
      case 'r2_endpoint': return t('error_r2_endpoint');
      case 'endpoint_format': return t('error_endpoint_format');
      case 'aws_region': return t('error_aws_region');
      case 'region_required': return t('error_region_required');
      case 'secret_required': return t('error_secret_required');
      case 'keyring': return t('keyring_missing');
      case 'in_use': return t('error_bucket_in_use');
      case 'unreadable': return t('error_unreadable');
      default: return undefined;
    }
  };
}

function SheetForm(props: { title: string; description: string; submit: string; pending: boolean; message: string | null; onSubmit: () => void; children: React.ReactNode }) {
  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        props.onSubmit();
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{props.title}</SheetTitle>
        <SheetDescription>{props.description}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">{props.children}</div>
      <SheetFooter className="border-t px-5 py-4">
        {props.message && <p role="alert" className="text-sm text-destructive">{props.message}</p>}
        <Button type="submit" pending={props.pending}>{props.submit}</Button>
      </SheetFooter>
    </form>
  );
}

function TargetForm(props: { target: StorageTargetView | null; save: Call; onDone: (message: string) => void }) {
  const t = useTranslations('AdminStorage');
  const explain = useExplain();
  const editing = props.target;
  const [values, setValues] = useState({
    create: !editing,
    id: editing?.id ?? '',
    label: editing?.label ?? '',
    provider: (editing?.provider ?? 'backblaze') as StorageProviderName,
    endpoint: editing?.endpoint ?? '',
    region: editing?.region ?? '',
    bucket: editing?.bucket ?? '',
    accessKeyId: editing?.accessKeyId ?? '',
    secretAccessKey: '',
  });
  const set = (field: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setValues(current => ({ ...current, [field]: event.target.value }));
  // The schema transforms (region from a Backblaze endpoint); the server parses the raw values again
  const form = useActionForm(SaveStorageTargetInput, () => props.save({ input: values }), () => props.onDone(t('saved', { label: values.label })), { explain });
  const err = form.fieldErrors;
  const preset = STORAGE_PRESETS[values.provider];
  const derivedRegion = values.provider === 'backblaze' ? backblazeRegion(values.endpoint) : null;
  const locked = Boolean(editing && editing.files > 0);

  return (
    <SheetForm
      title={editing ? t('edit_title', { label: editing.label }) : t('add_title')}
      description={editing ? t('edit_description') : t('add_description')}
      submit={editing ? t('save') : t('add_submit')}
      pending={form.pending}
      message={form.message}
      onSubmit={() => form.submit(values)}
    >
      <Field id="st-provider" label={t('provider_label')} hint={locked ? t('locked_hint') : undefined}>
        <select id="st-provider" className={selectClass} value={values.provider} onChange={set('provider')} disabled={locked} {...describedBy('st-provider', undefined, locked)}>
          {STORAGE_PROVIDERS.map(provider => <option key={provider} value={provider}>{t(`provider_${provider}`)}</option>)}
        </select>
      </Field>
      {!editing && (
        <Field id="st-id" label={t('id_label')} hint={t('id_hint')} error={err.id}>
          <Input id="st-id" className="num" autoComplete="off" spellCheck={false} value={values.id} onChange={set('id')} {...describedBy('st-id', err.id, true)} />
        </Field>
      )}
      <Field id="st-label" label={t('label_label')} error={err.label}>
        <Input id="st-label" value={values.label} onChange={set('label')} {...describedBy('st-label', err.label)} />
      </Field>
      {preset.endpoint === 'required' && (
        <Field
          id="st-endpoint"
          label={t('endpoint_label')}
          hint={derivedRegion ? t('endpoint_region', { region: derivedRegion }) : t(`endpoint_hint_${values.provider}`)}
          error={err.endpoint}
        >
          <Input id="st-endpoint" className="num" inputMode="url" autoComplete="off" spellCheck={false} value={values.endpoint} onChange={set('endpoint')} disabled={locked} {...describedBy('st-endpoint', err.endpoint, true)} />
        </Field>
      )}
      {preset.region === 'typed' && (
        <Field id="st-region" label={t('region_label')} hint={t(`region_hint_${values.provider === 's3' ? 's3' : 'other'}`)} error={err.region}>
          <Input id="st-region" className="num" autoComplete="off" spellCheck={false} value={values.region} onChange={set('region')} disabled={locked} {...describedBy('st-region', err.region, true)} />
        </Field>
      )}
      <Field id="st-bucket" label={t('bucket_label')} hint={values.provider === 'backblaze' ? t('bucket_hint_backblaze') : t('bucket_hint')} error={err.bucket}>
        <Input id="st-bucket" className="num" autoComplete="off" spellCheck={false} value={values.bucket} onChange={set('bucket')} disabled={locked} {...describedBy('st-bucket', err.bucket, true)} />
      </Field>
      <Field id="st-key" label={values.provider === 'backblaze' ? t('key_label_backblaze') : t('key_label')} hint={values.provider === 'backblaze' ? t('key_hint_backblaze') : undefined} error={err.accessKeyId}>
        <Input id="st-key" className="num" autoComplete="off" spellCheck={false} value={values.accessKeyId} onChange={set('accessKeyId')} {...describedBy('st-key', err.accessKeyId, values.provider === 'backblaze')} />
      </Field>
      <Field
        id="st-secret"
        label={values.provider === 'backblaze' ? t('secret_label_backblaze') : t('secret_label')}
        hint={editing ? t('secret_hint_keep') : values.provider === 'backblaze' ? t('secret_hint_backblaze') : t('secret_hint')}
        error={err.secretAccessKey}
      >
        <Input id="st-secret" type="password" className="num" autoComplete="new-password" value={values.secretAccessKey} onChange={set('secretAccessKey')} {...describedBy('st-secret', err.secretAccessKey, true)} />
      </Field>
    </SheetForm>
  );
}

function CorsForm(props: { target: StorageTargetView; origin: string; cors: Call; onDone: (message: string) => void }) {
  const t = useTranslations('AdminStorage');
  const [origins, setOrigins] = useState(props.origin);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startPending] = useTransition();
  const list = origins.split(/\s+/).map(origin => origin.trim()).filter(Boolean);
  const submit = () => {
    setMessage(null);
    startPending(async () => {
      const result = await props.cors({ input: { id: props.target.id, origins: list } });
      if (result.ok) {
        props.onDone(t('cors_applied', { label: props.target.label }));
        return;
      }
      setMessage(result.error.fieldErrors?.origins?.[0] === 'refused'
        ? t('error_cors', { message: result.error.message })
        : result.error.code === 'VALIDATION_ERROR' ? t('error_origins') : t('error_generic'));
    });
  };
  return (
    <SheetForm title={t('cors_title', { label: props.target.label })} description={t('cors_description')} submit={t('cors_submit')} pending={pending} message={message} onSubmit={submit}>
      <Field id="st-origins" label={t('origins_label')} hint={t('origins_hint')}>
        <textarea id="st-origins" className={cn(textareaClass, 'num')} rows={3} spellCheck={false} value={origins} onChange={event => setOrigins(event.target.value)} aria-describedby="st-origins-hint" />
      </Field>
    </SheetForm>
  );
}
