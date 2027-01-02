'use client';

import type { ImportEntity } from '../model';
import type { ImportBatchView } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { FileUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass } from '@/components/form/fieldProps';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { StatusBadge } from '@/components/StatusBadge';
import { IMPORT_TONE } from '@/components/statusTones';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { importContentType, isGroupEntity, MAX_IMPORT_BYTES } from '../model';
import { isWorking, useImportWords, useRefreshWhile } from './importWords';

export type ImportTargets = { properties: { id: string; name: string }[]; guests: boolean; storage: boolean };
type RequestUpload = (input: unknown) => Promise<{ key: string; url: string } | null>;
type OrgAction = (call: ActionCall<'org'>) => Promise<ActionResult<unknown>>;

const BASE = '/dashboard/imports';
const ENTITIES: ImportEntity[] = ['rooms', 'guests', 'reservations', 'menu_items'];

/**
 * Imports (FR-15.1, Unit 6.1): every batch the user may see, newest first, and "New import", which uploads a
 * CSV or XLSX straight to storage and opens a batch for it. The page refreshes while a file is being read.
 */
export function ImportsWorkspace(props: {
  batches: ImportBatchView[];
  targets: ImportTargets;
  timezone: string;
  requestUpload: RequestUpload;
  create: OrgAction;
}) {
  const t = useTranslations('Imports');
  const words = useImportWords(props.timezone);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  useRefreshWhile(props.batches.some(batch => isWorking(batch.status)));

  const start = () => {
    setKey(crypto.randomUUID());
    setOpen(true);
  };
  const newButton = (
    <Button type="button" onClick={start} disabled={!props.targets.storage}>
      <FileUp aria-hidden="true" />
      {t('new')}
    </Button>
  );

  return (
    <>
      <PageHeader help={<PageGuide page="imports" />} title={t('title_bar')} description={t('title_bar_description')} actions={props.batches.length > 0 && newButton} />

      {!props.targets.storage && (
        <div
          role="note"
          className="
            mb-4 rounded-md border border-signal-warn/40 bg-signal-warn/10 px-4
            py-3 text-sm
          "
        >
          <p className="font-medium">{t('storage_title')}</p>
          <p className="mt-0.5 text-muted-foreground">{t('storage_body')}</p>
        </div>
      )}

      {props.batches.length === 0
        ? <EmptyState icon={FileUp} title={t('empty_title')} description={t('empty_body')} action={newButton} />
        : (
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full min-w-176 text-sm">
                <caption className="sr-only">{t('caption')}</caption>
                <thead className="
                  border-b bg-muted/40 text-left text-xs text-muted-foreground
                "
                >
                  <tr>
                    <th scope="col" className="px-4 py-2 font-medium">{t('col_file')}</th>
                    <th scope="col" className="px-4 py-2 font-medium">{t('col_kind')}</th>
                    <th scope="col" className="px-4 py-2 font-medium">{t('col_property')}</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">{t('col_rows')}</th>
                    <th scope="col" className="px-4 py-2 font-medium">{t('col_status')}</th>
                    <th scope="col" className="px-4 py-2 font-medium">{t('col_started')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {props.batches.map(batch => (
                    <tr key={batch.id} className="hover:bg-accent/50">
                      <td className="max-w-72 px-4 py-2">
                        <Link
                          href={`${BASE}/${batch.id}`}
                          className="
                            block truncate font-medium underline-offset-4
                            hover:underline
                            focus-visible:outline-2
                            focus-visible:outline-offset-2
                            focus-visible:outline-ring
                          "
                        >
                          {batch.fileName}
                        </Link>
                        <span className="num text-xs text-muted-foreground">
                          {`${batch.fileFormat.toUpperCase()} · ${words.size(batch.fileBytes)}`}
                        </span>
                      </td>
                      <td className="px-4 py-2">{words.entity(batch.entity)}</td>
                      <td className="px-4 py-2 text-muted-foreground">{batch.propertyName ?? t('all_properties')}</td>
                      <td className="px-4 py-2 text-right num">{batch.rows === null ? '–' : words.count(batch.rows)}</td>
                      <td className="px-4 py-2">
                        <StatusBadge tone={IMPORT_TONE[batch.status]}>{words.status(batch.status)}</StatusBadge>
                      </td>
                      <td className="
                        px-4 py-2 num whitespace-nowrap text-muted-foreground
                      "
                      >
                        {words.time(batch.createdAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {open && (
            <NewImportForm
              targets={props.targets}
              submissionKey={key}
              requestUpload={props.requestUpload}
              create={props.create}
              onDone={(batchId) => {
                setOpen(false);
                router.push(`${BASE}/${batchId}`);
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}

type Problem = { field: 'entity' | 'propertyId' | 'file' | null; message: string; busyBatch?: string };

/**
 * Chooses what to import and where, then uploads: a signed URL for the exact type and size, a direct PUT
 * to storage, and `import.create` naming the key. The file never passes through the app server.
 */
function NewImportForm(props: { targets: ImportTargets; submissionKey: string; requestUpload: RequestUpload; create: OrgAction; onDone: (batchId: string) => void }) {
  const t = useTranslations('Imports');
  const words = useImportWords('UTC');
  const firstEntity = ENTITIES.find(entity => (isGroupEntity(entity) ? props.targets.guests : props.targets.properties.length > 0)) ?? 'guests';
  const [entity, setEntity] = useState<ImportEntity>(firstEntity);
  const [propertyId, setPropertyId] = useState(props.targets.properties[0]?.id ?? '');
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);
  const group = isGroupEntity(entity);
  const hints: Record<ImportEntity, string> = { rooms: t('entity_rooms_hint'), guests: t('entity_guests_hint'), reservations: t('entity_reservations_hint'), menu_items: t('entity_menu_items_hint') };
  const errorOf = (field: Problem['field']) => (problem?.field === field ? problem.message : undefined);

  const check = (): Problem | null => {
    if (!group && !propertyId) {
      return { field: 'propertyId', message: t('error_property') };
    }
    if (!file) {
      return { field: 'file', message: t('error_file_required') };
    }
    if (!importContentType(file.name)) {
      return { field: 'file', message: t('error_file_type') };
    }
    if (file.size === 0) {
      return { field: 'file', message: t('error_empty') };
    }
    if (file.size > MAX_IMPORT_BYTES) {
      return { field: 'file', message: t('error_file_size', { size: words.size(file.size) }) };
    }
    return null;
  };

  const submit = async () => {
    const invalid = check();
    setProblem(invalid);
    if (invalid || !file) {
      return;
    }
    setPending(true);
    try {
      const meta = { entity, propertyId: group ? null : propertyId, fileName: file.name, contentType: importContentType(file.name)!, bytes: file.size };
      const target = await props.requestUpload(meta);
      if (!target) {
        setProblem({ field: null, message: t('error_generic') });
        return;
      }
      const put = await fetch(target.url, { method: 'PUT', body: file, headers: { 'Content-Type': meta.contentType } }).catch(() => null);
      if (!put?.ok) {
        setProblem({ field: null, message: t('error_upload') });
        return;
      }
      const result = await props.create({ input: { ...meta, fileKey: target.key }, idempotencyKey: props.submissionKey });
      if (result.ok) {
        props.onDone((result.data as { batchId: string }).batchId);
        return;
      }
      const fields = result.error.fieldErrors ?? {};
      setProblem(fields.entity?.[0] === 'busy'
        ? { field: null, message: t('error_busy'), busyBatch: fields.batchId?.[0] }
        : fields.fileKey?.[0] === 'storage'
          ? { field: null, message: t('storage_body') }
          : fields.fileKey
            ? { field: null, message: t('error_upload') }
            : { field: null, message: result.error.code === 'FORBIDDEN' ? t('error_forbidden') : t('error_generic') });
    } finally {
      setPending(false);
    }
  };

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('new_title')}</SheetTitle>
        <SheetDescription>{t('new_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-5 px-5 py-4">
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">{t('field_entity')}</legend>
          <div className="divide-y rounded-md border">
            {ENTITIES.map((option) => {
              const available = isGroupEntity(option) ? props.targets.guests : props.targets.properties.length > 0;
              return (
                <label
                  key={option}
                  className={cn(`
                    flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm
                    transition-colors
                    has-checked:bg-accent/60
                  `, !available && `cursor-not-allowed opacity-50`)}
                >
                  <input
                    type="radio"
                    name="entity"
                    value={option}
                    checked={entity === option}
                    disabled={!available || pending}
                    onChange={() => setEntity(option)}
                    className="mt-0.5 size-4 accent-primary"
                  />
                  <span>
                    <span className="block font-medium">{words.entity(option)}</span>
                    <span className="block text-xs text-muted-foreground">{hints[option]}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        {group
          ? <p className="text-sm text-muted-foreground">{t('guests_scope')}</p>
          : (
              <Field id="import-property" label={t('field_property')} error={errorOf('propertyId')}>
                <select
                  id="import-property"
                  className={selectClass}
                  value={propertyId}
                  disabled={pending}
                  onChange={event => setPropertyId(event.target.value)}
                  {...describedBy('import-property', errorOf('propertyId'))}
                >
                  {props.targets.properties.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </Field>
            )}

        <Field
          id="import-file"
          label={t('field_file')}
          hint={file ? t('file_chosen', { name: file.name, size: words.size(file.size) }) : t('file_hint')}
          error={errorOf('file')}
        >
          <Input
            id="import-file"
            type="file"
            accept=".csv,.tsv,.txt,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={pending}
            onChange={(event) => {
              setFile(event.target.files?.[0] ?? null);
              setProblem(null);
            }}
            {...describedBy('import-file', errorOf('file'), true)}
          />
        </Field>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {problem && problem.field === null && (
          <p role="alert" className="text-sm text-destructive">
            {problem.message}
            {problem.busyBatch && (
              <>
                {' '}
                <Link
                  href={`${BASE}/${problem.busyBatch}`}
                  className="
                    font-medium text-foreground underline underline-offset-4
                  "
                >
                  {t('open_busy')}
                </Link>
              </>
            )}
          </p>
        )}
        <Button type="submit" pending={pending}>{pending ? t('uploading') : t('upload')}</Button>
      </SheetFooter>
    </form>
  );
}
