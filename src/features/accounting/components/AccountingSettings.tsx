'use client';

import type { AccountingSetup, AccountView, ChargeCodeView, TaxCodeView, TaxVersionView } from '../queries';
import type { ExplainField } from '@/components/form/useActionForm';
import type { ActionCall, ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { addDays } from '@/utils/BusinessDate';
import { cn } from '@/utils/Helpers';
import { formatMoney, toDecimalString } from '@/utils/money';
import { formatAd } from '@/utils/nepali-date';
import { ACCOUNT_TYPES, bpsToPercent, ChangeTaxRateInput, CHARGE_CATEGORIES, CreateAccountInput, CreateChargeCodeInput, CreateTaxCodeInput, TAX_KINDS, UpdateAccountInput, UpdateChargeCodeInput, UpdateTaxCodeInput } from '../model';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type Actions = {
  seed: PropertyAction;
  createAccount: PropertyAction;
  updateAccount: PropertyAction;
  createChargeCode: PropertyAction;
  updateChargeCode: PropertyAction;
  createTaxCode: PropertyAction;
  updateTaxCode: PropertyAction;
  changeTaxRate: PropertyAction;
};
type Props = {
  setup: AccountingSetup;
  property: { propertySlug: string; propertyId: string };
  currency: string;
  businessDate: string;
  /** Without actions the page is read-only (accounting.read). */
  actions?: Actions;
};
type Sheetful
  = | { kind: 'account'; account?: AccountView }
    | { kind: 'charge'; charge?: ChargeCodeView }
    | { kind: 'tax' }
    | { kind: 'tax_edit'; tax: TaxCodeView }
    | { kind: 'tax_rate'; tax: TaxCodeView }
    | null;

const th = 'px-3 py-2 text-xs font-medium text-muted-foreground';
const td = 'px-3 py-2 align-top';
const wide = 'max-sm:hidden';
const quiet = `
  text-muted-foreground
  hover:text-foreground
  focus-visible:text-foreground
`;
const check = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

/** The version in force on a date: [validFrom, validTo). */
function versionOn(tax: TaxCodeView, date: string): TaxVersionView | undefined {
  return tax.versions.find(v => (v.validFrom === null || v.validFrom <= date) && (v.validTo === null || date < v.validTo));
}

/**
 * Accounting settings (FR-12.1, FR-12.2, Unit 4.1): the charge codes and the taxes they carry, the taxes
 * with their rates over time, and the chart of accounts. Edits are in the side sheet; nothing is deleted,
 * so a tax gets a new rate from a date and accounts and charge codes are switched off.
 */
export function AccountingSettings(props: Props) {
  const t = useTranslations('AccountingSettings');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [sheet, setSheet] = useState<Sheetful>(null);
  const [key, setKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const { accounts, chargeCodes, taxCodes } = props.setup;
  const byId = new Map(accounts.map(a => [a.id, a]));
  const accountCell = (id: string) => {
    const a = byId.get(id);
    return a && (
      <>
        <span className="mr-2 num">{a.code}</span>
        {a.name}
      </>
    );
  };
  const money = (minor: string) => formatMoney(BigInt(minor), props.currency, locale);
  const date = (iso: string) => formatAd(iso, locale);
  const categoryWord = { room: t('category_room'), fnb: t('category_fnb'), misc: t('category_misc'), service_charge: t('category_misc'), tax: t('category_misc'), payment: t('category_misc') };
  const typeWord = { asset: t('type_asset'), liability: t('type_liability'), equity: t('type_equity'), revenue: t('type_revenue'), expense: t('type_expense') };
  const rate = (v: TaxVersionView) => (v.kind === 'percent'
    ? `${bpsToPercent(v.rateBps!)}%`
    : v.kind === 'fixed_per_night' ? t('rate_per_night', { amount: money(v.amountMinor!) }) : t('rate_per_person', { amount: money(v.amountMinor!) }));
  const slab = (min: string | null, max: string | null) => (min && max
    ? t('slab_between', { min: money(min), max: money(max) })
    : min ? t('slab_from', { min: money(min) }) : max ? t('slab_below', { max: money(max) }) : null);

  const open = (next: Sheetful) => {
    setKey(crypto.randomUUID());
    setNotice(null);
    setSheet(next);
  };
  const done = (message: string) => {
    setSheet(null);
    setNotice(message);
    router.refresh();
  };
  const edit = (label: string, onClick: () => void) => props.actions && (
    <Button variant="ghost" size="sm" className={quiet} aria-label={label} onClick={onClick}>{t('edit')}</Button>
  );
  const inactive = (
    <Badge
      variant="outline"
      className="font-normal text-muted-foreground"
    >
      {t('inactive')}
    </Badge>
  );
  const role = (key: string | null) => key && (
    <Badge
      variant="outline"
      className="font-normal"
    >
      {t('role', { role: key })}
    </Badge>
  );

  if (accounts.length === 0) {
    return (
      <div className="max-w-xl space-y-3 rounded-md border bg-card p-5 text-sm">
        <h2 className="font-medium">{t('empty_title')}</h2>
        <p className="text-muted-foreground">{t('empty_body')}</p>
        {props.actions ? <SeedButton {...props} onDone={() => done(t('seeded'))} /> : <p>{t('empty_read_only')}</p>}
        <p role="status" className={notice ? '' : 'sr-only'}>{notice}</p>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <p role="status" className={notice ? 'text-sm' : 'sr-only'}>{notice}</p>

      <section aria-labelledby="charges-title" className="space-y-2">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 id="charges-title" className="text-sm font-medium">{t('charges_title')}</h2>
            <p className="text-xs text-muted-foreground">{t('charges_hint')}</p>
          </div>
          {props.actions && <Button size="sm" variant="outline" onClick={() => open({ kind: 'charge' })}>{t('charge_new')}</Button>}
        </div>
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">{t('charges_title')}</caption>
            <thead className="border-b bg-muted/40">
              <tr>
                <th scope="col" className={th}>{t('col_code')}</th>
                <th scope="col" className={cn(th, 'w-1/4')}>{t('col_name')}</th>
                <th scope="col" className={cn(th, wide)}>{t('col_category')}</th>
                <th scope="col" className={cn(th, wide)}>{t('col_revenue_account')}</th>
                <th scope="col" className={th}>{t('col_taxes')}</th>
                {props.actions && (
                  <th scope="col" className={th}>
                    <span className="sr-only">
                      {t('col_actions')}
                    </span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {chargeCodes.map(charge => (
                <tr
                  key={charge.id}
                  className={cn(`
                    border-b
                    last:border-0
                  `, !charge.isActive && 'text-muted-foreground')}
                >
                  <td className={cn(td, 'num font-medium')}>{charge.code}</td>
                  <th scope="row" className={cn(td, 'font-normal')}>
                    <span className="flex flex-wrap items-center gap-2">
                      {charge.name}
                      {role(charge.systemKey)}
                      {!charge.isActive && inactive}
                    </span>
                  </th>
                  <td className={cn(td, wide)}>{categoryWord[charge.category]}</td>
                  <td className={cn(td, wide)}>{accountCell(charge.revenueAccountId)}</td>
                  <td className={td}>
                    {charge.taxes.length === 0
                      ? <span className="text-muted-foreground">{t('no_taxes')}</span>
                      : (
                          <ul className="space-y-0.5">
                            {charge.taxes.map(tax => (
                              <li key={`${tax.code}|${tax.slabMinMinor}`}>
                                <span className="num">{tax.code}</span>
                                {slab(tax.slabMinMinor, tax.slabMaxMinor) && (
                                  <span className="
                                    ml-2 text-xs text-muted-foreground
                                  "
                                  >
                                    {slab(tax.slabMinMinor, tax.slabMaxMinor)}
                                  </span>
                                )}
                              </li>
                            ))}
                          </ul>
                        )}
                  </td>
                  {props.actions && <td className="p-1 text-right">{edit(t('edit_label', { code: charge.code }), () => open({ kind: 'charge', charge }))}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="taxes-title" className="space-y-2">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 id="taxes-title" className="text-sm font-medium">{t('taxes_title')}</h2>
            <p className="text-xs text-muted-foreground">{t('taxes_hint')}</p>
          </div>
          {props.actions && <Button size="sm" variant="outline" onClick={() => open({ kind: 'tax' })}>{t('tax_new')}</Button>}
        </div>
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">{t('taxes_title')}</caption>
            <thead className="border-b bg-muted/40">
              <tr>
                <th scope="col" className={th}>{t('col_code')}</th>
                <th scope="col" className={cn(th, 'w-1/4')}>{t('col_name')}</th>
                <th scope="col" className={cn(th, 'text-right')}>{t('col_rate')}</th>
                <th scope="col" className={cn(th, wide, 'text-right')}>{t('col_order')}</th>
                <th scope="col" className={cn(th, wide)}>{t('col_owed_to')}</th>
                <th scope="col" className={th}>{t('col_changes')}</th>
                {props.actions && (
                  <th scope="col" className={th}>
                    <span className="sr-only">
                      {t('col_actions')}
                    </span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {taxCodes.map((tax) => {
                const now = versionOn(tax, props.businessDate);
                const next = tax.versions.find(v => v.validFrom !== null && v.validFrom > props.businessDate);
                const ended = !now && !next;
                return (
                  <tr
                    key={tax.code}
                    className={cn(`
                      border-b
                      last:border-0
                    `, ended && 'text-muted-foreground')}
                  >
                    <td className={cn(td, 'num font-medium')}>{tax.code}</td>
                    <th scope="row" className={cn(td, 'font-normal')}>
                      <span className="flex flex-wrap items-center gap-2">
                        {tax.name}
                        {now?.inclusive && (
                          <Badge
                            variant="outline"
                            className="font-normal"
                          >
                            {t('included')}
                          </Badge>
                        )}
                      </span>
                    </th>
                    <td className={cn(td, 'text-right', now?.kind === 'percent' && `
                      num
                    `)}
                    >
                      {now ? rate(now) : '–'}
                    </td>
                    <td className={cn(td, wide, 'text-right num')}>{now?.compoundOrder ?? '–'}</td>
                    <td className={cn(td, wide)}>{accountCell(tax.accountId)}</td>
                    <td className={cn(td, 'text-xs')}>
                      {next
                        ? t('changes_on', { date: date(next.validFrom!), rate: rate(next) })
                        : now?.validTo
                          ? t('ends_on', { date: date(addDays(now.validTo, -1)) })
                          : ended
                            ? t('ended')
                            : (
                                <span className="text-muted-foreground">
                                  {t('no_change')}
                                </span>
                              )}
                    </td>
                    {props.actions && (
                      <td className="p-1 text-right whitespace-nowrap">
                        {!ended && (
                          <Button variant="ghost" size="sm" className={quiet} aria-label={t('change_rate_label', { code: tax.code })} onClick={() => open({ kind: 'tax_rate', tax })}>
                            {t('change_rate')}
                          </Button>
                        )}
                        {edit(t('edit_label', { code: tax.code }), () => open({ kind: 'tax_edit', tax }))}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="accounts-title" className="space-y-2">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 id="accounts-title" className="text-sm font-medium">{t('accounts_title')}</h2>
            <p className="text-xs text-muted-foreground">{t('accounts_hint')}</p>
          </div>
          {props.actions && <Button size="sm" variant="outline" onClick={() => open({ kind: 'account' })}>{t('account_new')}</Button>}
        </div>
        <div className="overflow-x-auto rounded-md border bg-card">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">{t('accounts_title')}</caption>
            <thead className="border-b bg-muted/40">
              <tr>
                <th scope="col" className={th}>{t('col_code')}</th>
                <th scope="col" className={cn(th, 'w-full')}>{t('col_name')}</th>
                <th scope="col" className={th}>{t('col_type')}</th>
                {props.actions && (
                  <th scope="col" className={th}>
                    <span className="sr-only">
                      {t('col_actions')}
                    </span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {accounts.map(a => (
                <tr
                  key={a.id}
                  className={cn(`
                    border-b
                    last:border-0
                  `, !a.isActive && 'text-muted-foreground')}
                >
                  <td className={cn(td, 'num font-medium')}>{a.code}</td>
                  <th scope="row" className={cn(td, 'font-normal')}>
                    <span className="flex flex-wrap items-center gap-2">
                      {a.name}
                      {role(a.systemKey)}
                      {!a.isActive && inactive}
                    </span>
                  </th>
                  <td className={td}>{typeWord[a.type]}</td>
                  {props.actions && <td className="p-1 text-right">{edit(t('edit_label', { code: a.code }), () => open({ kind: 'account', account: a }))}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {props.actions && (
        <Sheet open={sheet !== null} onOpenChange={value => !value && setSheet(null)}>
          <SheetContent className="
            w-full gap-0 overflow-y-auto
            sm:max-w-md
          "
          >
            {sheet?.kind === 'account' && <AccountForm {...props} actions={props.actions} account={sheet.account} submissionKey={key} onDone={done} />}
            {sheet?.kind === 'charge' && <ChargeForm {...props} actions={props.actions} charge={sheet.charge} submissionKey={key} onDone={done} />}
            {sheet?.kind === 'tax' && <TaxForm {...props} actions={props.actions} submissionKey={key} onDone={done} />}
            {sheet?.kind === 'tax_edit' && <TaxEditForm {...props} actions={props.actions} tax={sheet.tax} submissionKey={key} onDone={done} />}
            {sheet?.kind === 'tax_rate' && <TaxRateForm {...props} actions={props.actions} tax={sheet.tax} submissionKey={key} onDone={done} />}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}

type FormProps = Props & { actions: Actions; submissionKey: string; onDone: (message: string) => void };

function SeedButton(props: Props & { onDone: () => void }) {
  const t = useTranslations('AccountingSettings');
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const seed = async () => {
    setPending(true);
    setFailed(false);
    const result = await props.actions!.seed({ ...props.property, input: {}, idempotencyKey: crypto.randomUUID() });
    setPending(false);
    if (result.ok) {
      props.onDone();
    } else {
      setFailed(true);
    }
  };
  return (
    <>
      <Button size="sm" pending={pending} onClick={seed}>{t('seed')}</Button>
      {failed && <p role="alert" className="text-destructive">{t('error_generic')}</p>}
    </>
  );
}

/** Messages for the server's field reasons, shared by every form here. */
function useExplain(): ExplainField {
  const t = useTranslations('AccountingSettings');
  return (_field, reason, detail) => {
    switch (reason) {
      case 'taken': return t('error_taken');
      case 'type': return t('error_account_type');
      case 'inactive': return t('error_account_inactive');
      case 'system': return t('error_system');
      case 'in_use': return t('error_in_use', { code: detail.usedBy?.[0] ?? '' });
      case 'overlap': return t('error_overlap');
      case 'order': return t('error_slab_order');
      case 'not_found': return t('error_not_found');
      case 'past': return t('error_past');
      case 'before_current': return t('error_before_current');
      case 'ended': return t('error_ended');
      default: return undefined;
    }
  };
}

function SheetForm(props: { title: string; description: string; submit: string; pending: boolean; message: string | null; onSubmit: () => void; children: React.ReactNode }) {
  const t = useTranslations('AccountingSettings');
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

function AccountForm(props: FormProps & { account?: AccountView }) {
  const t = useTranslations('AccountingSettings');
  const explain = useExplain();
  const editing = props.account;
  const [values, setValues] = useState({ code: '', name: editing?.name ?? '', type: 'revenue' as string, isActive: editing?.isActive ?? true });
  const typeWord = { asset: t('type_asset'), liability: t('type_liability'), equity: t('type_equity'), revenue: t('type_revenue'), expense: t('type_expense') };
  const create = useActionForm(CreateAccountInput, input => props.actions.createAccount({ ...props.property, input, idempotencyKey: props.submissionKey }), () => props.onDone(t('saved', { code: values.code.toUpperCase() })), { explain, detailKeys: ['usedBy'] });
  const update = useActionForm(UpdateAccountInput, input => props.actions.updateAccount({ ...props.property, input, idempotencyKey: props.submissionKey }), () => props.onDone(t('saved', { code: editing!.code })), { explain, detailKeys: ['usedBy'] });
  const form = editing ? update : create;
  const err = form.fieldErrors;

  return (
    <SheetForm
      title={editing ? t('account_edit_title', { code: editing.code }) : t('account_new_title')}
      description={editing ? t('account_edit_description') : t('account_new_description')}
      submit={editing ? t('save') : t('account_create')}
      pending={form.pending}
      message={form.message}
      onSubmit={() => (editing ? update.submit({ id: editing.id, name: values.name, isActive: values.isActive }) : create.submit(values))}
    >
      {!editing && (
        <Field id="a-code" label={t('code_label')} hint={t('account_code_hint')} error={err.code}>
          <Input id="a-code" className="num uppercase" value={values.code} onChange={e => setValues(v => ({ ...v, code: e.target.value }))} {...describedBy('a-code', err.code, true)} />
        </Field>
      )}
      <Field id="a-name" label={t('name_label')} error={err.name}>
        <Input id="a-name" value={values.name} onChange={e => setValues(v => ({ ...v, name: e.target.value }))} {...describedBy('a-name', err.name)} />
      </Field>
      {!editing && (
        <Field id="a-type" label={t('type_label')} hint={t('type_hint')}>
          <select id="a-type" className={selectClass} value={values.type} onChange={e => setValues(v => ({ ...v, type: e.target.value }))} aria-describedby="a-type-hint">
            {ACCOUNT_TYPES.map(type => <option key={type} value={type}>{typeWord[type]}</option>)}
          </select>
        </Field>
      )}
      {editing && (
        <div className="space-y-1.5">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className={check} checked={values.isActive} onChange={e => setValues(v => ({ ...v, isActive: e.target.checked }))} aria-describedby={err.isActive ? 'a-active-error' : undefined} />
            {t('active')}
          </label>
          {err.isActive && (
            <p
              id="a-active-error"
              className="text-xs text-destructive"
            >
              {err.isActive}
            </p>
          )}
        </div>
      )}
    </SheetForm>
  );
}

function ChargeForm(props: FormProps & { charge?: ChargeCodeView }) {
  const t = useTranslations('AccountingSettings');
  const explain = useExplain();
  const editing = props.charge;
  const decimal = (minor: string | null) => (minor === null ? '' : toDecimalString(BigInt(minor), props.currency).replace(/\.0+$/, ''));
  const revenue = props.setup.accounts.filter(a => a.type === 'revenue' && (a.isActive || a.id === editing?.revenueAccountId));
  const [values, setValues] = useState({
    code: '',
    name: editing?.name ?? '',
    category: (editing?.category ?? 'misc') as string,
    revenueAccountId: editing?.revenueAccountId ?? revenue[0]?.id ?? '',
    isActive: editing?.isActive ?? true,
  });
  // One slab per tax here; the first of each code the charge carries
  const [taxes, setTaxes] = useState(() => Object.fromEntries(props.setup.taxCodes.map((tax) => {
    const on = editing?.taxes.find(x => x.code === tax.code);
    return [tax.code, { on: Boolean(on), slabMin: decimal(on?.slabMinMinor ?? null), slabMax: decimal(on?.slabMaxMinor ?? null) }];
  })));
  const chosen = props.setup.taxCodes.filter(tax => taxes[tax.code]!.on).map(tax => ({ code: tax.code, slabMin: taxes[tax.code]!.slabMin, slabMax: taxes[tax.code]!.slabMax }));
  const categoryWord = { room: t('category_room'), fnb: t('category_fnb'), misc: t('category_misc') };
  const done = () => props.onDone(t('saved', { code: editing?.code ?? values.code.toUpperCase() }));
  const create = useActionForm(CreateChargeCodeInput, input => props.actions.createChargeCode({ ...props.property, input, idempotencyKey: props.submissionKey }), done, { explain });
  const update = useActionForm(UpdateChargeCodeInput, input => props.actions.updateChargeCode({ ...props.property, input, idempotencyKey: props.submissionKey }), done, { explain });
  const form = editing ? update : create;
  const err = form.fieldErrors;
  const taxError = (code: string, field: 'code' | 'slabMin' | 'slabMax') => err[`taxes.${chosen.findIndex(c => c.code === code)}.${field}`];
  const setTax = (code: string, patch: Partial<{ on: boolean; slabMin: string; slabMax: string }>) => setTaxes(all => ({ ...all, [code]: { ...all[code]!, ...patch } }));
  const fields = { name: values.name, category: editing?.category === 'room' ? 'room' : values.category, revenueAccountId: values.revenueAccountId, taxes: chosen };

  return (
    <SheetForm
      title={editing ? t('charge_edit_title', { code: editing.code }) : t('charge_new_title')}
      description={t('charge_description')}
      submit={editing ? t('save') : t('charge_create')}
      pending={form.pending}
      message={form.message}
      onSubmit={() => (editing ? update.submit({ id: editing.id, isActive: values.isActive, ...fields }) : create.submit({ code: values.code, ...fields }))}
    >
      {!editing && (
        <Field id="c-code" label={t('code_label')} hint={t('charge_code_hint')} error={err.code}>
          <Input id="c-code" className="num uppercase" value={values.code} onChange={e => setValues(v => ({ ...v, code: e.target.value }))} {...describedBy('c-code', err.code, true)} />
        </Field>
      )}
      <Field id="c-name" label={t('name_label')} error={err.name}>
        <Input id="c-name" value={values.name} onChange={e => setValues(v => ({ ...v, name: e.target.value }))} {...describedBy('c-name', err.name)} />
      </Field>
      {editing?.category !== 'room' && (
        <Field id="c-category" label={t('category_label')}>
          <select id="c-category" className={selectClass} value={values.category} onChange={e => setValues(v => ({ ...v, category: e.target.value }))}>
            {CHARGE_CATEGORIES.filter(c => c !== 'room').map(c => <option key={c} value={c}>{categoryWord[c]}</option>)}
          </select>
        </Field>
      )}
      <Field id="c-account" label={t('revenue_account_label')} error={err.revenueAccountId}>
        <select id="c-account" className={cn(selectClass, 'num')} value={values.revenueAccountId} onChange={e => setValues(v => ({ ...v, revenueAccountId: e.target.value }))} {...describedBy('c-account', err.revenueAccountId)}>
          {revenue.map(a => <option key={a.id} value={a.id}>{`${a.code} ${a.name}`}</option>)}
        </select>
      </Field>
      <fieldset className="space-y-3 border-t pt-4">
        <legend className="text-sm font-medium">{t('taxes_legend')}</legend>
        <p className="text-xs text-muted-foreground">{t('taxes_legend_hint')}</p>
        {props.setup.taxCodes.map((tax) => {
          const row = taxes[tax.code]!;
          const id = `c-tax-${tax.code}`;
          const minError = taxError(tax.code, 'slabMin');
          const maxError = taxError(tax.code, 'slabMax');
          return (
            <div key={tax.code} className="space-y-2">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className={check} checked={row.on} onChange={e => setTax(tax.code, { on: e.target.checked })} />
                <span className="num">{tax.code}</span>
                <span className="text-muted-foreground">{tax.name}</span>
              </label>
              {row.on && (
                <div className="grid grid-cols-2 gap-3 pl-6">
                  <Field id={`${id}-min`} label={t('slab_min_label')} error={minError}>
                    <Input id={`${id}-min`} inputMode="decimal" className="num" placeholder={t('slab_any')} value={row.slabMin} onChange={e => setTax(tax.code, { slabMin: e.target.value })} {...describedBy(`${id}-min`, minError)} />
                  </Field>
                  <Field id={`${id}-max`} label={t('slab_max_label')} error={maxError}>
                    <Input id={`${id}-max`} inputMode="decimal" className="num" placeholder={t('slab_any')} value={row.slabMax} onChange={e => setTax(tax.code, { slabMax: e.target.value })} {...describedBy(`${id}-max`, maxError)} />
                  </Field>
                </div>
              )}
            </div>
          );
        })}
      </fieldset>
      {editing && editing.systemKey === null && (
        <label className="flex items-center gap-2 border-t pt-4 text-sm">
          <input type="checkbox" className={check} checked={values.isActive} onChange={e => setValues(v => ({ ...v, isActive: e.target.checked }))} />
          {t('active')}
        </label>
      )}
    </SheetForm>
  );
}

/** Kind, rate or amount, inclusive and order: shared by a new tax and a rate change. */
function RateFields(props: { values: RateValues; set: (patch: Partial<RateValues>) => void; errors: Record<string, string>; currency: string; prefix: string }) {
  const t = useTranslations('AccountingSettings');
  const kindWord = { percent: t('kind_percent'), fixed_per_night: t('kind_per_night'), fixed_per_person: t('kind_per_person') };
  const { values, set, errors, prefix } = props;
  return (
    <>
      <Field id={`${prefix}-kind`} label={t('kind_label')}>
        <select id={`${prefix}-kind`} className={selectClass} value={values.kind} onChange={e => set({ kind: e.target.value as RateValues['kind'] })}>
          {TAX_KINDS.map(kind => <option key={kind} value={kind}>{kindWord[kind]}</option>)}
        </select>
      </Field>
      {values.kind === 'percent'
        ? (
            <Field id={`${prefix}-percent`} label={t('percent_label')} error={errors.percent}>
              <Input
                id={`${prefix}-percent`}
                inputMode="decimal"
                className="num"
                value={values.percent}
                onChange={e => set({ percent: e.target.value })}
                {...describedBy(`${prefix}-percent`, errors.percent)}
              />
            </Field>
          )
        : (
            <Field id={`${prefix}-amount`} label={t('amount_label', { currency: props.currency })} hint={values.kind === 'fixed_per_person' ? t('amount_person_hint') : t('amount_night_hint')} error={errors.amount}>
              <Input id={`${prefix}-amount`} inputMode="decimal" className="num" value={values.amount} onChange={e => set({ amount: e.target.value })} {...describedBy(`${prefix}-amount`, errors.amount, true)} />
            </Field>
          )}
      <Field id={`${prefix}-order`} label={t('order_label')} hint={t('order_hint')} error={errors.compoundOrder}>
        <select id={`${prefix}-order`} className={cn(selectClass, 'num')} value={values.compoundOrder} onChange={e => set({ compoundOrder: Number.parseInt(e.target.value, 10) })} aria-describedby={`${prefix}-order-hint`}>
          {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => <option key={n} value={n}>{n}</option>)}
        </select>
      </Field>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className={cn('mt-0.5', check)} checked={values.inclusive} onChange={e => set({ inclusive: e.target.checked })} />
        <span>
          {t('inclusive_label')}
          <span className="block text-xs text-muted-foreground">{t('inclusive_hint')}</span>
        </span>
      </label>
    </>
  );
}
type RateValues = { kind: 'percent' | 'fixed_per_night' | 'fixed_per_person'; percent: string; amount: string; inclusive: boolean; compoundOrder: number };

function TaxForm(props: FormProps) {
  const t = useTranslations('AccountingSettings');
  const explain = useExplain();
  const liabilities = props.setup.accounts.filter(a => a.type === 'liability' && a.isActive);
  const [values, setValues] = useState({ code: '', name: '', accountId: liabilities[0]?.id ?? '' });
  const [rate, setRate] = useState<RateValues>({ kind: 'percent', percent: '', amount: '', inclusive: false, compoundOrder: 1 });
  const form = useActionForm(CreateTaxCodeInput, input => props.actions.createTaxCode({ ...props.property, input, idempotencyKey: props.submissionKey }), () => props.onDone(t('saved', { code: values.code.toUpperCase() })), { explain });
  const err = form.fieldErrors;

  return (
    <SheetForm title={t('tax_new_title')} description={t('tax_new_description')} submit={t('tax_create')} pending={form.pending} message={form.message} onSubmit={() => form.submit({ ...values, ...rate })}>
      <Field id="t-code" label={t('code_label')} hint={t('charge_code_hint')} error={err.code}>
        <Input id="t-code" className="num uppercase" value={values.code} onChange={e => setValues(v => ({ ...v, code: e.target.value }))} {...describedBy('t-code', err.code, true)} />
      </Field>
      <Field id="t-name" label={t('name_label')} error={err.name}>
        <Input id="t-name" value={values.name} onChange={e => setValues(v => ({ ...v, name: e.target.value }))} {...describedBy('t-name', err.name)} />
      </Field>
      <RateFields values={rate} set={patch => setRate(r => ({ ...r, ...patch }))} errors={err} currency={props.currency} prefix="t" />
      <Field id="t-account" label={t('owed_to_label')} error={err.accountId}>
        <select id="t-account" className={cn(selectClass, 'num')} value={values.accountId} onChange={e => setValues(v => ({ ...v, accountId: e.target.value }))} {...describedBy('t-account', err.accountId)}>
          {liabilities.map(a => <option key={a.id} value={a.id}>{`${a.code} ${a.name}`}</option>)}
        </select>
      </Field>
    </SheetForm>
  );
}

function TaxEditForm(props: FormProps & { tax: TaxCodeView }) {
  const t = useTranslations('AccountingSettings');
  const explain = useExplain();
  const liabilities = props.setup.accounts.filter(a => a.type === 'liability' && (a.isActive || a.id === props.tax.accountId));
  const [values, setValues] = useState({ name: props.tax.name, accountId: props.tax.accountId });
  const form = useActionForm(UpdateTaxCodeInput, input => props.actions.updateTaxCode({ ...props.property, input, idempotencyKey: props.submissionKey }), () => props.onDone(t('saved', { code: props.tax.code })), { explain });
  const err = form.fieldErrors;

  return (
    <SheetForm title={t('tax_edit_title', { code: props.tax.code })} description={t('tax_edit_description')} submit={t('save')} pending={form.pending} message={form.message} onSubmit={() => form.submit({ code: props.tax.code, ...values })}>
      <Field id="te-name" label={t('name_label')} error={err.name}>
        <Input id="te-name" value={values.name} onChange={e => setValues(v => ({ ...v, name: e.target.value }))} {...describedBy('te-name', err.name)} />
      </Field>
      <Field id="te-account" label={t('owed_to_label')} error={err.accountId}>
        <select id="te-account" className={cn(selectClass, 'num')} value={values.accountId} onChange={e => setValues(v => ({ ...v, accountId: e.target.value }))} {...describedBy('te-account', err.accountId)}>
          {liabilities.map(a => <option key={a.id} value={a.id}>{`${a.code} ${a.name}`}</option>)}
        </select>
      </Field>
    </SheetForm>
  );
}

function TaxRateForm(props: FormProps & { tax: TaxCodeView }) {
  const t = useTranslations('AccountingSettings');
  const explain = useExplain();
  const current = versionOn(props.tax, props.businessDate) ?? props.tax.versions.at(-1)!;
  const [end, setEnd] = useState(false);
  const [from, setFrom] = useState(() => addDays(props.businessDate, 1));
  const [rate, setRate] = useState<RateValues>(() => ({
    kind: current.kind,
    percent: current.rateBps === null ? '' : bpsToPercent(current.rateBps),
    amount: current.amountMinor === null ? '' : toDecimalString(BigInt(current.amountMinor), props.currency).replace(/\.0+$/, ''),
    inclusive: current.inclusive,
    compoundOrder: current.compoundOrder,
  }));
  const form = useActionForm(ChangeTaxRateInput, input => props.actions.changeTaxRate({ ...props.property, input, idempotencyKey: props.submissionKey }), () => props.onDone(end ? t('ended_saved', { code: props.tax.code }) : t('rate_saved', { code: props.tax.code })), { explain });
  const err = form.fieldErrors;

  return (
    <SheetForm
      title={t('rate_title', { code: props.tax.code })}
      description={t('rate_description')}
      submit={end ? t('end_submit') : t('rate_submit')}
      pending={form.pending}
      message={form.message}
      onSubmit={() => form.submit(end ? { end: true, code: props.tax.code, from } : { end: false, code: props.tax.code, from, ...rate })}
    >
      <fieldset className="space-y-2">
        <legend className="sr-only">{t('rate_choice')}</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="end" className={check} checked={!end} onChange={() => setEnd(false)} />
          {t('rate_new')}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name="end" className={check} checked={end} onChange={() => setEnd(true)} />
          {t('rate_end')}
        </label>
      </fieldset>
      <Field id="r-from" label={end ? t('end_from_label') : t('from_label')} hint={t('from_hint')} error={err.from}>
        <Input id="r-from" type="date" className="num" min={props.businessDate} value={from} onChange={e => setFrom(e.target.value)} {...describedBy('r-from', err.from, true)} />
      </Field>
      {!end && <RateFields values={rate} set={patch => setRate(r => ({ ...r, ...patch }))} errors={err} currency={props.currency} prefix="r" />}
    </SheetForm>
  );
}
