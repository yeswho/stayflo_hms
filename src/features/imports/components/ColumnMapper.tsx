'use client';

import type { DateFormat, ImportField, ImportMapping, SplitName } from '../fields';
import type { ImportEntity } from '../model';
import type { ImportTemplateView } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { CircleAlert } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { describedBy, selectClass } from '@/components/form/fieldProps';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatMoney } from '@/utils/money';
import { checkMapping, DATE_FORMATS, IMPORT_FIELDS, mapRow, ONE_OF, suggestDateFormat } from '../fields';
import { suggestMapping } from '../suggest';
import { useFieldWords } from './fieldWords';

type OrgAction = (call: ActionCall<'org'>) => Promise<ActionResult<unknown>>;

export type ColumnMapperProps = {
  batchId: string;
  entity: ImportEntity;
  columns: string[];
  preview: { rowNo: number; cells: string[] }[];
  /** The property's currency, for prices; null for guests. */
  currency: string | null;
  /** The saved mapping, or null to start from the headings' suggestions. */
  mapping: ImportMapping | null;
  templateId: string | null;
  templates: ImportTemplateView[];
  save: OrgAction;
  saveTemplate: OrgAction;
};

const SAMPLE_CHARS = 24;

/**
 * Column mapping (FR-15.2, Unit 6.2): one row per field with the file's column that feeds it, its format
 * where one is needed, and how the first row reads; below, the first rows as they will be imported, cells
 * that can't be read marked. Starts from the headings' suggestions; a template maps the whole file at once.
 */
export function ColumnMapper(props: ColumnMapperProps) {
  const t = useTranslations('Imports');
  const words = useFieldWords();
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const fields = IMPORT_FIELDS[props.entity];
  const samples = props.preview.map(row => row.cells);
  const [mapping, setMapping] = useState<ImportMapping>(() => props.mapping ?? suggestMapping(props.entity, props.columns, samples));
  const [templateId, setTemplateId] = useState(props.templateId);
  const [saved, setSaved] = useState(props.mapping !== null);
  const [pending, setPending] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [chosen, setChosen] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [naming, setNaming] = useState(false);
  const [templateName, setTemplateName] = useState('');
  const [templatePending, setTemplatePending] = useState(false);
  const [templateError, setTemplateError] = useState<string | null>(null);

  const rows = props.preview.map(row => ({ rowNo: row.rowNo, cells: row.cells, ...mapRow(props.entity, mapping, props.columns, row.cells, props.currency) }));
  const mappedFields = fields.filter(field => mapping[field.key]);
  const problemRows = rows.filter(row => mappedFields.some(field => row.errors[field.key])).length;
  const missing = checkMapping(props.entity, mapping, { columns: props.columns, complete: true }).errors;
  const missingCount = Object.keys(missing).length;
  const used = new Set(Object.values(mapping).map(map => map.column));
  const unused = props.columns.filter(column => !used.has(column));
  const sampleOf = (column: number) => samples.map(cells => cells[column] ?? '').find(Boolean) ?? '';
  const label = (key: string) => words.label(key);

  const change = (next: ImportMapping) => {
    setMapping(next);
    setSaved(false);
    setErrors({});
    setFailure(null);
  };

  const setColumn = (field: ImportField, column: string) => {
    const { [field.key]: _, ...rest } = mapping;
    if (column === '') {
      change(rest);
      return;
    }
    const index = props.columns.indexOf(column);
    change({
      ...rest,
      [field.key]: field.type === 'date'
        ? { column, format: mapping[field.key]?.format ?? suggestDateFormat(samples.map(cells => cells[index] ?? '').filter(Boolean)) }
        : { column },
    });
  };

  const setFormat = (key: string, format: DateFormat) => change({ ...mapping, [key]: { ...mapping[key]!, format } });

  const fieldErrorText = (code: string | undefined) => {
    if (!code) {
      return undefined;
    }
    return code === 'column' ? t('error_map_column') : t('error_map_required');
  };

  const applyTemplate = () => {
    const template = props.templates.find(item => item.id === chosen);
    if (!template) {
      return;
    }
    const { mapping: fitted } = checkMapping(props.entity, template.mapping, { columns: props.columns, complete: false });
    change(fitted);
    setTemplateId(template.id);
    setNotice(t('template_applied', { name: template.name, missing: Object.keys(template.mapping).length - Object.keys(fitted).length }));
  };

  const save = async () => {
    if (missingCount > 0) {
      setErrors(Object.fromEntries(Object.entries(missing).map(([key, codes]) => [key, codes[0]!])));
      return;
    }
    setPending(true);
    setFailure(null);
    const result = await props.save({ input: { batchId: props.batchId, mapping, templateId } });
    setPending(false);
    if (result.ok) {
      setSaved(true);
      router.refresh();
      return;
    }
    const fieldErrors = result.error.fieldErrors ?? {};
    if (result.error.code === 'VALIDATION_ERROR' && !fieldErrors.templateId) {
      setErrors(Object.fromEntries(Object.entries(fieldErrors).map(([key, codes]) => [key, codes[0] ?? 'required'])));
      return;
    }
    setFailure(result.error.code === 'CONFLICT' ? t('error_map_late') : t('error_generic'));
  };

  const existingTemplate = props.templates.find(item => item.name.toLowerCase() === templateName.trim().toLowerCase());

  const storeTemplate = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = templateName.trim();
    if (!name) {
      setTemplateError(t('template_name_required'));
      return;
    }
    setTemplatePending(true);
    setTemplateError(null);
    const result = await props.saveTemplate({ input: { entity: props.entity, name, mapping } });
    setTemplatePending(false);
    if (!result.ok) {
      setTemplateError(t('template_error'));
      return;
    }
    setTemplateId((result.data as { templateId: string }).templateId);
    setNaming(false);
    setTemplateName('');
    setNotice(t('template_saved', { name }));
    router.refresh();
  };

  const display = (field: ImportField, value: unknown): React.ReactNode => {
    if (value === null || value === undefined) {
      return <span className="text-muted-foreground">–</span>;
    }
    switch (field.type) {
      case 'name': {
        const name = value as SplitName;
        return (
          <>
            {name.first}
            {name.last && (
              <>
                <span aria-hidden="true" className="text-muted-foreground"> / </span>
                <span className="sr-only">, </span>
                {name.last}
              </>
            )}
          </>
        );
      }
      case 'money':
        return <span className="num">{formatMoney(BigInt(value as string), props.currency ?? 'NPR', locale)}</span>;
      case 'bool':
        return value ? words.yes : words.no;
      case 'list':
        return (value as string[]).join(', ');
      case 'date':
      case 'int':
      case 'code':
        return <span className="num">{String(value)}</span>;
      default:
        return String(value);
    }
  };

  /** A cell that can't be read: what the file holds, marked, with the reason for screen readers and on hover. */
  const problem = (raw: string, reason: string) => (
    <span
      title={reason}
      className="inline-flex items-center gap-1 text-destructive"
    >
      <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />
      {raw || reason}
      {raw && <span className="sr-only">{` (${reason})`}</span>}
    </span>
  );

  const requirement = (field: ImportField) => {
    if (field.required) {
      return t('required');
    }
    const group = ONE_OF[props.entity].find(keys => keys.includes(field.key));
    return group ? t('required_or', { other: group.filter(key => key !== field.key).map(label).join(', ') }) : null;
  };

  const first = rows[0];

  return (
    <section aria-labelledby="mapping-heading" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="max-w-2xl">
          <h2 id="mapping-heading" className="text-base font-semibold">{t('map_title')}</h2>
          <p className="text-sm text-pretty text-muted-foreground">{t('map_body')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {props.templates.length > 0 && (
            <>
              <label htmlFor="mapping-template" className="sr-only">{t('template_label')}</label>
              <select
                id="mapping-template"
                className={cn(selectClass, 'w-56')}
                value={chosen}
                onChange={event => setChosen(event.target.value)}
              >
                <option value="">{t('template_choose')}</option>
                {props.templates.map(template => <option key={template.id} value={template.id}>{template.name}</option>)}
              </select>
              <Button type="button" variant="outline" disabled={!chosen} onClick={applyTemplate}>{t('template_apply')}</Button>
            </>
          )}
          {!naming && (
            <Button type="button" variant="outline" disabled={mappedFields.length === 0} onClick={() => setNaming(true)}>{t('template_save')}</Button>
          )}
        </div>
      </div>

      {naming && (
        <form
          onSubmit={event => void storeTemplate(event)}
          className="
            flex flex-wrap items-start gap-2 rounded-md border bg-card px-4 py-3
          "
        >
          <div className="min-w-56 flex-1">
            <label htmlFor="template-name" className="text-sm font-medium">{t('template_name')}</label>
            <Input
              id="template-name"
              className="mt-1"
              value={templateName}
              maxLength={80}
              autoFocus
              disabled={templatePending}
              onChange={event => setTemplateName(event.target.value)}
              {...describedBy('template-name', templateError ?? undefined, Boolean(existingTemplate))}
            />
            {templateError
              ? (
                  <p
                    id="template-name-error"
                    className="mt-1 text-sm text-destructive"
                  >
                    {templateError}
                  </p>
                )
              : existingTemplate && (
                <p
                  id="template-name-hint"
                  className="mt-1 text-sm text-muted-foreground"
                >
                  {t('template_replace_note')}
                </p>
              )}
          </div>
          <div className="
            flex gap-2
            sm:mt-6
          "
          >
            <Button type="button" variant="ghost" disabled={templatePending} onClick={() => setNaming(false)}>{t('template_cancel')}</Button>
            <Button type="submit" pending={templatePending}>{existingTemplate ? t('template_replace') : t('template_save_confirm')}</Button>
          </div>
        </form>
      )}

      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}

      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-sm">
          <caption className="sr-only">{t('map_caption')}</caption>
          <thead className="
            border-b bg-muted/40 text-left text-xs text-muted-foreground
          "
          >
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">{t('col_field')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('col_column')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('col_format')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('col_example')}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {fields.map((field) => {
              const id = `map-${field.key}`;
              const map = mapping[field.key];
              const error = fieldErrorText(errors[field.key]);
              const need = requirement(field);
              const firstError = first?.errors[field.key];
              return (
                <tr key={field.key} className="align-top">
                  <th scope="row" className="px-3 py-2 text-left font-normal">
                    <label htmlFor={id} className="font-medium">{label(field.key)}</label>
                    {need && (
                      <span className="block text-xs text-muted-foreground">
                        {need}
                      </span>
                    )}
                  </th>
                  <td className="w-[34%] min-w-48 px-3 py-1.5">
                    <select
                      id={id}
                      className={selectClass}
                      value={map?.column ?? ''}
                      disabled={pending}
                      onChange={event => setColumn(field, event.target.value)}
                      {...describedBy(id, error)}
                    >
                      <option value="">{t('not_imported')}</option>
                      {props.columns.map((column, index) => {
                        const sample = sampleOf(index);
                        return (
                          <option key={column} value={column}>
                            {sample ? `${column} · ${sample.length > SAMPLE_CHARS ? `${sample.slice(0, SAMPLE_CHARS)}…` : sample}` : column}
                          </option>
                        );
                      })}
                    </select>
                    {error && (
                      <p
                        id={`${id}-error`}
                        className="mt-1 text-xs text-destructive"
                      >
                        {error}
                      </p>
                    )}
                  </td>
                  <td className="px-3 py-1.5 text-muted-foreground">
                    {field.type === 'date' && map && (
                      <select
                        className={selectClass}
                        aria-label={t('format_for', { field: label(field.key) })}
                        value={map.format ?? 'ymd'}
                        disabled={pending}
                        onChange={event => setFormat(field.key, event.target.value as DateFormat)}
                      >
                        {DATE_FORMATS.map(format => <option key={format} value={format}>{words.format(format)}</option>)}
                      </select>
                    )}
                    {field.type === 'name' && map && (
                      <span className="block pt-2 text-xs">
                        {t('name_split')}
                      </span>
                    )}
                    {field.type === 'money' && map && props.currency && (
                      <span className="block pt-2 text-xs">
                        {t('money_in', { currency: props.currency })}
                      </span>
                    )}
                  </td>
                  <td className="max-w-64 truncate px-3 py-2">
                    {map && first && (firstError
                      ? problem(first.cells[props.columns.indexOf(map.column)] ?? '', words.error(firstError))
                      : display(field, first.values[field.key]))}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="space-y-3">
        <div>
          <h3 className="text-sm font-semibold">{t('preview_mapped_title')}</h3>
          <p className="text-sm text-muted-foreground">
            {mappedFields.length === 0 ? t('preview_none') : t('preview_mapped_body', { shown: rows.length })}
            {problemRows > 0 && (
              <span className="text-destructive">
                {' '}
                {t('preview_problems', { count: problemRows })}
              </span>
            )}
          </p>
        </div>
        {mappedFields.length > 0 && (
          <div className="overflow-x-auto rounded-lg border bg-card">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('preview_mapped_caption', { shown: rows.length })}</caption>
              <thead className="
                border-b bg-muted/40 text-left text-xs text-muted-foreground
              "
              >
                <tr>
                  <th
                    scope="col"
                    className="w-0 px-3 py-2 text-right font-medium"
                  >
                    {t('col_row')}
                  </th>
                  {mappedFields.map(field => (
                    <th
                      key={field.key}
                      scope="col"
                      className="px-3 py-2 font-medium whitespace-nowrap"
                    >
                      <span className="text-foreground">{label(field.key)}</span>
                      <span className="block font-normal">{mapping[field.key]!.column}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map(row => (
                  <tr key={row.rowNo}>
                    <th
                      scope="row"
                      className="
                        px-3 py-1.5 text-right num font-normal
                        text-muted-foreground
                      "
                    >
                      {row.rowNo}
                    </th>
                    {mappedFields.map((field) => {
                      const error = row.errors[field.key];
                      return (
                        <td
                          key={field.key}
                          className="
                            max-w-56 truncate px-3 py-1.5 whitespace-nowrap
                          "
                        >
                          {error
                            ? problem(row.cells[props.columns.indexOf(mapping[field.key]!.column)] ?? '', words.error(error))
                            : display(field, row.values[field.key])}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="
        flex flex-wrap items-center justify-between gap-3 border-t pt-4
      "
      >
        <div className="space-y-0.5 text-sm">
          <p className={missingCount > 0
            ? 'text-foreground'
            : `text-muted-foreground`}
          >
            {missingCount > 0 ? t('required_left', { count: missingCount }) : t('required_done')}
          </p>
          {unused.length > 0 && <p className="text-muted-foreground">{t('unused_columns', { columns: unused.join(', ') })}</p>}
        </div>
        <div className="flex items-center gap-3">
          <p role="status" className="text-sm text-muted-foreground">{saved && !pending ? t('mapping_saved') : ''}</p>
          <Button type="button" pending={pending} onClick={() => void save()}>{t('save_mapping')}</Button>
        </div>
      </div>
      {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
    </section>
  );
}
