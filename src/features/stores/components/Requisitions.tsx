'use client';

import type { RequisitionRow, RequisitionsView } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { ClipboardList, Plus, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { Field } from '@/components/form/Field';
import { describedBy, textareaClass } from '@/components/form/fieldProps';
import { SearchSelect } from '@/components/form/SearchSelect';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatCount, formatInstant, toDevanagariDigits } from '@/utils/nepali-date';
import { fromMilli, toMilli } from '@/utils/quantity';
import { CloseRequisitionInput, IssueRequisitionInput, RequestStockInput } from '../model';
import { QuantityInput } from './QuantityInput';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type Property = { propertySlug: string; propertyId: string };
type Sheetful = { kind: 'request' } | { kind: 'issue' | 'close' | 'withdraw'; requisition: RequisitionRow } | null;

const selectClass = `
  h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs
  outline-none
  focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50
  aria-invalid:border-destructive
`;

const min = (a: bigint, b: bigint) => (a < b ? a : b);

/**
 * Restaurant & kitchen → Stock requests (Unit 15.5, FR-28.5): the kitchen asks a store for what it needs and
 * sees what is waiting and what came; the storekeeper issues each request in full or in part, or closes
 * it with a reason. Issuing is an ordinary issue to the kitchen, at average cost.
 */
export function Requisitions(props: {
  view: RequisitionsView;
  timezone: string;
  property: Property;
  request: PropertyAction | null;
  withdraw: PropertyAction | null;
  issue: PropertyAction | null;
  close: PropertyAction | null;
}) {
  const t = useTranslations('Requisitions');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const { view } = props;
  const [sheet, setSheet] = useState<Sheetful>(null);
  const [submissionKey, setSubmissionKey] = useState(() => crypto.randomUUID());
  const [notice, setNotice] = useState<string | null>(null);
  const open = (next: Sheetful) => {
    setSubmissionKey(crypto.randomUUID());
    setNotice(null);
    setSheet(next);
  };
  const done = (message: string) => {
    setSheet(null);
    setNotice(message);
    router.refresh();
  };

  if (view.stores.length === 0) {
    return <EmptyState icon={ClipboardList} title={t('empty_stores_title')} description={t('empty_stores_body')} />;
  }

  return (
    <div className="space-y-8">
      {(props.request || notice) && (
        <div className="flex flex-wrap items-center gap-2">
          {props.request && (
            <Button type="button" onClick={() => open({ kind: 'request' })}>
              <Plus aria-hidden="true" />
              {t('request')}
            </Button>
          )}
          {notice && (
            <p
              role="status"
              className="w-full text-sm text-muted-foreground"
            >
              {notice}
            </p>
          )}
        </div>
      )}

      <section aria-labelledby="req-waiting" className="space-y-3">
        <h2 id="req-waiting" className="text-base font-semibold">
          {t('waiting_heading')}
          {view.waiting.length > 0 && (
            <span className="ml-2 num text-sm font-normal text-muted-foreground">
              {formatCount(view.waiting.length, locale)}
            </span>
          )}
        </h2>
        {view.waiting.length === 0
          ? <p className="text-sm text-muted-foreground">{t('waiting_none')}</p>
          : (
              <ul className="divide-y rounded-lg border bg-card">
                {view.waiting.map(r => (
                  <RequestRow
                    key={r.id}
                    row={r}
                    timezone={props.timezone}
                    actions={(
                      <>
                        {props.issue && <Button type="button" size="sm" onClick={() => open({ kind: 'issue', requisition: r })}>{t('issue')}</Button>}
                        {props.close && <Button type="button" size="sm" variant="ghost" onClick={() => open({ kind: 'close', requisition: r })}>{t('close')}</Button>}
                        {!props.close && props.withdraw && r.mine && r.status === 'open' && (
                          <Button type="button" size="sm" variant="ghost" onClick={() => open({ kind: 'withdraw', requisition: r })}>{t('withdraw')}</Button>
                        )}
                      </>
                    )}
                  />
                ))}
              </ul>
            )}
      </section>

      <section aria-labelledby="req-recent" className="space-y-3">
        <h2 id="req-recent" className="text-base font-semibold">{t('recent_heading')}</h2>
        {view.recent.length === 0
          ? <p className="text-sm text-muted-foreground">{t('recent_none')}</p>
          : (
              <ul className="divide-y rounded-lg border bg-card">
                {view.recent.map(r => <RequestRow key={r.id} row={r} timezone={props.timezone} />)}
              </ul>
            )}
      </section>

      <Sheet open={sheet !== null} onOpenChange={next => !next && setSheet(null)}>
        <SheetContent className="
          w-full overflow-y-auto p-0
          sm:max-w-lg
        "
        >
          {sheet?.kind === 'request' && props.request && (
            <RequestForm view={view} property={props.property} save={props.request} submissionKey={submissionKey} onDone={() => done(t('request_done'))} />
          )}
          {sheet?.kind === 'issue' && props.issue && (
            <IssueForm
              view={view}
              requisition={sheet.requisition}
              property={props.property}
              save={props.issue}
              submissionKey={submissionKey}
              onDone={status => done(status === 'issued' ? t('issue_done_all') : t('issue_done_part'))}
            />
          )}
          {(sheet?.kind === 'close' || sheet?.kind === 'withdraw') && (sheet.kind === 'close' ? props.close : props.withdraw) && (
            <CloseForm
              kind={sheet.kind}
              requisition={sheet.requisition}
              property={props.property}
              save={(sheet.kind === 'close' ? props.close : props.withdraw)!}
              onDone={() => done(sheet.kind === 'close' ? t('close_done') : t('withdraw_done'))}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

/** One request: who asked which store and when, its status, and each item asked for against what came. */
function RequestRow(props: { row: RequisitionRow; timezone: string; actions?: React.ReactNode }) {
  const t = useTranslations('Requisitions');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { row } = props;
  const digits = (text: string) => (locale === 'ne' ? toDevanagariDigits(text) : text);
  const nameOf = (line: { name: string; nameNe: string | null }) => (locale === 'ne' && line.nameNe ? line.nameNe : line.name);
  const headingId = `req-${row.id}`;
  return (
    <li aria-labelledby={headingId} className="space-y-2 px-4 py-3">
      <div className="
        flex flex-wrap items-start justify-between gap-x-4 gap-y-2
      "
      >
        <div className="min-w-0">
          <p id={headingId} className="text-sm font-medium">
            {row.store}
            <span className="font-normal text-muted-foreground">
              {' · '}
              {row.requestedBy}
              {' · '}
              <time dateTime={row.createdAt} className="num">{formatInstant(row.createdAt, locale, props.timezone)}</time>
            </span>
          </p>
          <p className={cn('text-xs', row.status === 'part_issued'
            ? `text-signal-warn`
            : `text-muted-foreground`)}
          >
            {t(`status_${row.status}`)}
            {row.closeReason && ` · ${row.closeReason}`}
          </p>
        </div>
        {props.actions && <div className="flex shrink-0 flex-wrap gap-2">{props.actions}</div>}
      </div>
      <table className="w-full max-w-xl text-sm">
        <caption className="sr-only">{t('lines_caption', { store: row.store })}</caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">{t('col_item')}</th>
            <th scope="col">{t('col_asked')}</th>
            <th scope="col">{t('col_issued')}</th>
          </tr>
        </thead>
        <tbody>
          {row.lines.map(line => (
            <tr key={line.itemId}>
              <th scope="row" className="py-0.5 pr-4 text-left font-normal">{nameOf(line)}</th>
              <td className="py-0.5 pr-4 text-right num whitespace-nowrap">
                {digits(line.requested)}
                {' '}
                <span className="text-muted-foreground">{t(`unit_${line.unit}` as 'unit_kg')}</span>
              </td>
              <td className="
                w-32 py-0.5 text-right num whitespace-nowrap
                text-muted-foreground
              "
              >
                {line.issued === '0' ? '—' : t('issued_amount', { quantity: digits(line.issued) })}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {row.note && <p className="text-xs text-muted-foreground">{row.note}</p>}
    </li>
  );
}

function SheetForm(props: { title: string; description: string; submit: string; pending: boolean; message: string | null; onSubmit: () => void; children: React.ReactNode; destructive?: boolean }) {
  const t = useTranslations('Requisitions');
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
        <Button type="submit" variant={props.destructive ? 'destructive' : 'default'} pending={props.pending}>{props.pending ? t('saving') : props.submit}</Button>
      </SheetFooter>
    </form>
  );
}

type LineDraft = { key: string; itemId: string; quantity: string };

/** Asks a store for stock: the store, the items and quantities, and a note. */
function RequestForm(props: { view: RequisitionsView; property: Property; save: PropertyAction; submissionKey: string; onDone: () => void }) {
  const t = useTranslations('Requisitions');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { view } = props;
  const nameOf = (row: { name: string; nameNe: string | null }) => (locale === 'ne' && row.nameNe ? row.nameNe : row.name);
  const [storeId, setStoreId] = useState(view.stores[0]!.id);
  const [note, setNote] = useState('');
  const blank = (): LineDraft => ({ key: crypto.randomUUID(), itemId: '', quantity: '' });
  const [lines, setLines] = useState<LineDraft[]>(() => [blank()]);
  const form = useActionForm(
    RequestStockInput,
    input => props.save({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(),
    {
      explain: (field) => {
        if (field.endsWith('.quantity')) {
          return t('error_quantity');
        }
        if (field.endsWith('.itemId')) {
          return t('error_item');
        }
        return ({ lines: t('error_lines'), storeId: t('error_store') } as Record<string, string>)[field];
      },
    },
  );
  const err = form.fieldErrors;
  const update = (key: string, patch: Partial<LineDraft>) => setLines(all => all.map(l => (l.key === key ? { ...l, ...patch } : l)));
  const used = new Set(lines.map(l => l.itemId));
  const heldIn = (itemId: string) => view.items.find(i => i.id === itemId)?.held.find(h => h.storeId === storeId)?.quantity ?? '0';

  return (
    <SheetForm
      title={t('request_title')}
      description={t('request_description')}
      submit={t('request_save')}
      pending={form.pending}
      message={form.message}
      onSubmit={() => form.submit({ storeId, note, lines: lines.filter(l => l.itemId !== '' || l.quantity !== '').map(l => ({ itemId: l.itemId, quantity: l.quantity })) } as never)}
    >
      <Field id="r-store" label={t('store')} error={err.storeId}>
        <select id="r-store" className={selectClass} value={storeId} onChange={e => setStoreId(e.target.value)} {...describedBy('r-store', err.storeId)}>
          {view.stores.map(s => <option key={s.id} value={s.id}>{nameOf(s)}</option>)}
        </select>
      </Field>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('lines')}</legend>
        {err.lines && <p className="text-xs text-destructive">{err.lines}</p>}
        <ol className="space-y-2">
          {lines.map((line, index) => {
            const item = view.items.find(i => i.id === line.itemId);
            const lineError = err[`lines.${index}.itemId`] ?? err[`lines.${index}.quantity`];
            return (
              <li key={line.key} className="space-y-1">
                <div className="grid grid-cols-[1fr_7rem_auto] items-end gap-2">
                  <div className="space-y-1">
                    <Label
                      htmlFor={`r-${index}-item`}
                      className={cn(index > 0 && `sr-only`)}
                    >
                      {t('item')}
                    </Label>
                    <SearchSelect
                      id={`r-${index}-item`}
                      value={line.itemId}
                      placeholder={t('item_pick')}
                      aria-invalid={err[`lines.${index}.itemId`] ? true : undefined}
                      onChange={itemId => update(line.key, { itemId })}
                      options={view.items.filter(i => i.id === line.itemId || !used.has(i.id)).map(i => ({
                        value: i.id,
                        label: nameOf(i),
                        keywords: [i.name, i.nameNe],
                        hint: t(`unit_${i.unit}` as 'unit_kg'),
                      }))}
                    />
                  </div>
                  <div className="space-y-1">
                    <Label
                      htmlFor={`r-${index}-qty`}
                      className={cn(index > 0 && `sr-only`)}
                    >
                      {t('quantity')}
                    </Label>
                    <QuantityInput
                      id={`r-${index}-qty`}
                      label={item ? t('quantity_in', { unit: t(`unit_${item.unit}` as 'unit_kg') }) : t('quantity')}
                      unit={item ? t(`unit_${item.unit}` as 'unit_kg') : null}
                      value={line.quantity}
                      invalid={Boolean(err[`lines.${index}.quantity`])}
                      describedBy={lineError ? `r-${index}-error` : item ? `r-${index}-held` : undefined}
                      onChange={quantity => update(line.key, { quantity })}
                    />
                  </div>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label={t('line_remove', { number: index + 1 })}
                    disabled={lines.length === 1}
                    onClick={() => setLines(all => all.filter(l => l.key !== line.key))}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </div>
                {lineError
                  ? (
                      <p
                        id={`r-${index}-error`}
                        className="text-xs text-destructive"
                      >
                        {lineError}
                      </p>
                    )
                  : item && (
                    <p
                      id={`r-${index}-held`}
                      className="text-xs text-muted-foreground"
                    >
                      {t('holds', { quantity: locale === 'ne' ? toDevanagariDigits(heldIn(item.id)) : heldIn(item.id), unit: t(`unit_${item.unit}` as 'unit_kg') })}
                    </p>
                  )}
              </li>
            );
          })}
        </ol>
        {view.items.length > lines.length && (
          <Button type="button" size="sm" variant="outline" onClick={() => setLines(all => [...all, blank()])}>
            <Plus aria-hidden="true" />
            {t('line_add')}
          </Button>
        )}
      </fieldset>
      <div className="space-y-1.5">
        <Label htmlFor="r-note">{t('note')}</Label>
        <textarea id="r-note" rows={2} className={textareaClass} value={note} onChange={e => setNote(e.target.value)} />
      </div>
    </SheetForm>
  );
}

/**
 * Issues a request: for each item, what is still to come and what the store holds, and how much goes now,
 * filled with as much as can go. A part issue leaves the rest waiting.
 */
function IssueForm(props: { view: RequisitionsView; requisition: RequisitionRow; property: Property; save: PropertyAction; submissionKey: string; onDone: (status: string) => void }) {
  const t = useTranslations('Requisitions');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { requisition } = props;
  const digits = (text: string) => (locale === 'ne' ? toDevanagariDigits(text) : text);
  const nameOf = (line: { name: string; nameNe: string | null }) => (locale === 'ne' && line.nameNe ? line.nameNe : line.name);
  const heldMilli = (itemId: string) => toMilli(props.view.items.find(i => i.id === itemId)?.held.find(h => h.storeId === requisition.storeId)?.quantity ?? '0');
  const remainingMilli = (line: RequisitionRow['lines'][number]) => toMilli(line.requested) - toMilli(line.issued);
  const open = requisition.lines.filter(line => remainingMilli(line) > 0n);
  const [quantities, setQuantities] = useState<Record<string, string>>(() =>
    Object.fromEntries(open.map(line => [line.itemId, fromMilli(min(remainingMilli(line), heldMilli(line.itemId)))])),
  );
  const form = useActionForm(
    IssueRequisitionInput,
    input => props.save({ ...props.property, input, idempotencyKey: props.submissionKey }),
    result => props.onDone((result.data as { status?: string }).status ?? 'part_issued'),
    {
      explain: (field, reason, detail) => {
        if (field.endsWith('.quantity')) {
          if (reason === 'over_balance') {
            return t('error_over_balance', { held: digits(detail[field]?.[1] ?? '0') });
          }
          return reason === 'over_remaining' ? t('error_over_remaining', { remaining: digits(detail[field]?.[1] ?? '0') }) : t('error_quantity');
        }
        return ({ lines: t('error_nothing'), requisitionId: t('error_gone') } as Record<string, string>)[field];
      },
    },
  );
  const err = form.fieldErrors;

  return (
    <SheetForm
      title={t('issue_title')}
      description={t('issue_description', { store: requisition.store, by: requisition.requestedBy })}
      submit={t('issue_save')}
      pending={form.pending}
      message={form.message ?? err.lines ?? err.requisitionId ?? null}
      onSubmit={() => form.submit({ requisitionId: requisition.id, lines: open.map(line => ({ itemId: line.itemId, quantity: quantities[line.itemId] ?? '' })) } as never)}
    >
      <table className="w-full text-sm">
        <caption className="sr-only">{t('lines_caption', { store: requisition.store })}</caption>
        <thead>
          <tr className="text-left text-xs text-muted-foreground">
            <th scope="col" className="pb-2 font-medium">{t('col_item')}</th>
            <th scope="col" className="pb-2 text-right font-medium">{t('col_to_come')}</th>
            <th scope="col" className="pb-2 text-right font-medium">{t('col_held')}</th>
            <th scope="col" className="w-28 pb-2 pl-3 font-medium">{t('col_now')}</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {open.map((line, index) => {
            const error = err[`lines.${index}.quantity`];
            const unit = t(`unit_${line.unit}` as 'unit_kg');
            return (
              <tr key={line.itemId} className="align-top">
                <th scope="row" className="py-2 pr-2 text-left font-normal">
                  <label htmlFor={`i-${index}`}>{nameOf(line)}</label>
                  {error && (
                    <p
                      id={`i-${index}-error`}
                      className="mt-0.5 text-xs text-destructive"
                    >
                      {error}
                    </p>
                  )}
                </th>
                <td className="py-2 text-right num whitespace-nowrap">
                  {digits(fromMilli(remainingMilli(line)))}
                  {' '}
                  <span className="text-muted-foreground">{unit}</span>
                </td>
                <td className={cn('py-2 text-right num whitespace-nowrap', heldMilli(line.itemId) < remainingMilli(line)
                  ? `text-signal-warn`
                  : `text-muted-foreground`)}
                >
                  {digits(fromMilli(heldMilli(line.itemId)))}
                </td>
                <td className="py-1 pl-3">
                  <Input
                    id={`i-${index}`}
                    inputMode="decimal"
                    className="num"
                    value={quantities[line.itemId] ?? ''}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={error ? `i-${index}-error` : undefined}
                    onChange={e => setQuantities(all => ({ ...all, [line.itemId]: e.target.value }))}
                  />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="text-xs text-muted-foreground">{t('issue_footnote')}</p>
    </SheetForm>
  );
}

/** Closes a request (the storekeeper) or withdraws one (whoever asked), with a reason. */
function CloseForm(props: { kind: 'close' | 'withdraw'; requisition: RequisitionRow; property: Property; save: PropertyAction; onDone: () => void }) {
  const t = useTranslations('Requisitions');
  const [reason, setReason] = useState('');
  const form = useActionForm(
    CloseRequisitionInput,
    input => props.save({ ...props.property, input }),
    () => props.onDone(),
    { explain: field => ({ reason: t('error_reason'), requisitionId: t('error_gone') } as Record<string, string>)[field] },
  );
  const err = form.fieldErrors;
  return (
    <SheetForm
      title={t(`${props.kind}_title`)}
      description={t(`${props.kind}_description`, { store: props.requisition.store })}
      submit={t(`${props.kind}_save`)}
      pending={form.pending}
      message={form.message ?? err.requisitionId ?? null}
      destructive
      onSubmit={() => form.submit({ requisitionId: props.requisition.id, reason } as never)}
    >
      <Field id="c-reason" label={t('reason')} hint={t(`${props.kind}_reason_hint`)} error={err.reason} required>
        <Input id="c-reason" autoFocus value={reason} aria-required="true" onChange={e => setReason(e.target.value)} {...describedBy('c-reason', err.reason, true)} />
      </Field>
    </SheetForm>
  );
}
