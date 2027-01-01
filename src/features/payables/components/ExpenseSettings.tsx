'use client';

import type { ExpenseSettingsView } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatMoney, minorDigits, toDecimalString } from '@/utils/money';
import { PayablesSettingsInput, SaveExpenseCategoryInput } from '../model';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type Category = ExpenseSettingsView['categories'][number];
type Sheetful = { kind: 'category'; category: Category | null } | { kind: 'limit' } | null;

const th = 'px-3 py-2 text-xs font-medium text-muted-foreground';
const td = 'px-3 py-2';

/**
 * Settings → Accounting, money out (Unit 15.2): the categories the desk picks when it spends, each to an
 * expense account, and the approval limit above which an expense waits for a manager. Read-only without
 * accounting.manage.
 */
export function ExpenseSettings(props: {
  view: ExpenseSettingsView;
  currency: string;
  property: { propertySlug: string; propertyId: string };
  /** Both null without accounting.manage. */
  saveCategory: PropertyAction | null;
  saveLimit: PropertyAction | null;
}) {
  const t = useTranslations('Expenses');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [sheet, setSheet] = useState<Sheetful>(null);
  const [key, setKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const open = (next: NonNullable<Sheetful>) => {
    setKey(crypto.randomUUID());
    setNotice(null);
    setSheet(next);
  };
  const done = (message: string) => {
    setSheet(null);
    setNotice(message);
    router.refresh();
  };

  return (
    <div className="space-y-8">
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      <section aria-labelledby="x-limit-title" className="space-y-2">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 id="x-limit-title" className="text-sm font-medium">{t('limit_title')}</h2>
            <p className="text-xs text-muted-foreground">{t('limit_hint')}</p>
          </div>
          {props.saveLimit && <Button size="sm" variant="outline" onClick={() => open({ kind: 'limit' })}>{t('limit_change')}</Button>}
        </div>
        <p className="
          rounded-md border bg-card px-4 py-3 num text-lg font-semibold
        "
        >
          {formatMoney(BigInt(props.view.limitMinor), props.currency, locale)}
        </p>
      </section>

      <section aria-labelledby="x-categories-title" className="space-y-2">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 id="x-categories-title" className="text-sm font-medium">{t('categories_title')}</h2>
            <p className="text-xs text-muted-foreground">{t('categories_hint')}</p>
          </div>
          {props.saveCategory && props.view.accounts.length > 0 && <Button size="sm" variant="outline" onClick={() => open({ kind: 'category', category: null })}>{t('category_new')}</Button>}
        </div>
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">{t('categories_title')}</caption>
            <thead className="border-b bg-muted/40">
              <tr>
                <th scope="col" className={cn(th, 'w-full')}>{t('category_name')}</th>
                <th
                  scope="col"
                  className={cn(th, `
                    hidden
                    sm:table-cell
                  `)}
                >
                  {t('category_name_ne')}
                </th>
                <th scope="col" className={cn(th, 'whitespace-nowrap')}>{t('category_account')}</th>
                {props.saveCategory && (
                  <th scope="col" className={th}>
                    <span className="sr-only">
                      {t('col_actions')}
                    </span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {props.view.categories.map(c => (
                <tr
                  key={c.id}
                  className={cn(`
                    border-b
                    last:border-0
                  `, !c.isActive && 'text-muted-foreground')}
                >
                  <th scope="row" className={cn(td, 'font-normal')}>
                    <span className="flex flex-wrap items-center gap-2">
                      {c.name}
                      {!c.isActive && <StatusBadge tone="neutral">{t('inactive')}</StatusBadge>}
                    </span>
                  </th>
                  <td
                    lang="ne"
                    className={cn(td, `
                      hidden whitespace-nowrap
                      sm:table-cell
                    `)}
                  >
                    {c.nameNe ?? '—'}
                  </td>
                  <td className={cn(td, 'whitespace-nowrap')}>
                    <span className="num">{c.code}</span>
                    <span className="
                      hidden text-muted-foreground
                      md:inline
                    "
                    >
                      {` · ${c.account}`}
                    </span>
                  </td>
                  {props.saveCategory && (
                    <td className="p-1 text-right">
                      <Button variant="ghost" size="sm" aria-label={t('category_edit_label', { name: c.name })} onClick={() => open({ kind: 'category', category: c })}>{t('edit')}</Button>
                    </td>
                  )}
                </tr>
              ))}
              {props.view.categories.length === 0 && (
                <tr>
                  <td
                    colSpan={4}
                    className="px-3 py-6 text-center text-muted-foreground"
                  >
                    {t('categories_empty')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <Sheet open={sheet !== null} onOpenChange={next => !next && setSheet(null)}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {sheet?.kind === 'category' && props.saveCategory && (
            <CategoryForm category={sheet.category} accounts={props.view.accounts} property={props.property} save={props.saveCategory} submissionKey={key} onDone={name => done(t('category_saved', { name }))} />
          )}
          {sheet?.kind === 'limit' && props.saveLimit && (
            <LimitForm limitMinor={props.view.limitMinor} currency={props.currency} property={props.property} save={props.saveLimit} submissionKey={key} onDone={() => done(t('limit_saved'))} />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function SheetForm(props: { title: string; description: string; submit: string; pending: boolean; message: string | null; onSubmit: () => void; children: React.ReactNode }) {
  const t = useTranslations('Expenses');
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
        <Button type="submit" pending={props.pending}>{props.pending ? t('saving') : props.submit}</Button>
      </SheetFooter>
    </form>
  );
}

function CategoryForm(props: {
  category: Category | null;
  accounts: ExpenseSettingsView['accounts'];
  property: { propertySlug: string; propertyId: string };
  save: PropertyAction;
  submissionKey: string;
  onDone: (name: string) => void;
}) {
  const t = useTranslations('Expenses');
  const editing = props.category;
  const [values, setValues] = useState({
    name: editing?.name ?? '',
    nameNe: editing?.nameNe ?? '',
    accountId: editing?.accountId ?? props.accounts[0]?.id ?? '',
    isActive: editing?.isActive ?? true,
  });
  const form = useActionForm(
    SaveExpenseCategoryInput,
    input => props.save({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(values.name.trim()),
    {
      explain: (field, reason) => ({
        name: reason === 'taken' ? t('error_category_taken') : t('error_category_name'),
        nameNe: t('error_category_name'),
        accountId: t('error_category_account'),
      } as Record<string, string>)[field],
    },
  );
  const err = form.fieldErrors;
  // An inactive account a category still names stays choosable, so saving it doesn't silently move it
  const accounts = editing && !props.accounts.some(a => a.id === editing.accountId)
    ? [{ id: editing.accountId, code: editing.code, name: editing.account }, ...props.accounts]
    : props.accounts;

  return (
    <SheetForm
      title={editing ? t('category_edit_title', { name: editing.name }) : t('category_new_title')}
      description={t('category_description')}
      submit={editing ? t('save') : t('category_create')}
      pending={form.pending}
      message={form.message}
      onSubmit={() => form.submit({ id: editing?.id ?? null, ...values })}
    >
      <Field id="c-name" label={t('category_name')} error={err.name} required>
        <Input id="c-name" value={values.name} aria-required="true" onChange={e => setValues(v => ({ ...v, name: e.target.value }))} {...describedBy('c-name', err.name)} />
      </Field>
      <Field id="c-name-ne" label={t('category_name_ne')} hint={t('category_name_ne_hint')} error={err.nameNe}>
        <Input id="c-name-ne" lang="ne" value={values.nameNe} onChange={e => setValues(v => ({ ...v, nameNe: e.target.value }))} {...describedBy('c-name-ne', err.nameNe, true)} />
      </Field>
      <Field id="c-account" label={t('category_account')} hint={t('category_account_hint')} error={err.accountId} required>
        <select id="c-account" className={selectClass} value={values.accountId} aria-required="true" onChange={e => setValues(v => ({ ...v, accountId: e.target.value }))} {...describedBy('c-account', err.accountId, true)}>
          {accounts.map(a => <option key={a.id} value={a.id}>{`${a.code} · ${a.name}`}</option>)}
        </select>
      </Field>
      {editing && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-primary" checked={values.isActive} onChange={e => setValues(v => ({ ...v, isActive: e.target.checked }))} />
          {t('category_active')}
        </label>
      )}
    </SheetForm>
  );
}

function LimitForm(props: {
  limitMinor: string;
  currency: string;
  property: { propertySlug: string; propertyId: string };
  save: PropertyAction;
  submissionKey: string;
  onDone: () => void;
}) {
  const t = useTranslations('Expenses');
  const tp = useTranslations('Payables');
  const [limit, setLimit] = useState(() => toDecimalString(BigInt(props.limitMinor), props.currency));
  const form = useActionForm(
    PayablesSettingsInput,
    input => props.save({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(),
    { explain: (_field, reason) => (reason === 'decimals' ? tp('error_decimals', { currency: props.currency, digits: minorDigits(props.currency) }) : t('error_limit')) },
  );

  return (
    <SheetForm title={t('limit_title')} description={t('limit_description')} submit={t('save')} pending={form.pending} message={form.message} onSubmit={() => form.submit({ approvalLimit: limit })}>
      <Field id="l-limit" label={t('limit_label', { currency: props.currency })} hint={t('limit_field_hint')} error={form.fieldErrors.approvalLimit} required>
        <Input id="l-limit" inputMode="decimal" className="num" value={limit} aria-required="true" onChange={e => setLimit(e.target.value)} {...describedBy('l-limit', form.fieldErrors.approvalLimit, true)} />
      </Field>
    </SheetForm>
  );
}
