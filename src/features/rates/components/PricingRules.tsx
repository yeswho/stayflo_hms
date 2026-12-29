'use client';

import type { PreviewRow, PricingRuleRow, PricingRulesData } from '../queries';
import type { PropertyAction, PropertyRef } from './types';
import type { ExplainField } from '@/components/form/useActionForm';
import { TrendingUp } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, useTransition } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/utils/Helpers';
import { formatAd } from '@/utils/nepali-date';
import { SavePricingRuleInput, SetPricingLimitsInput } from '../model';
import { gridAmount } from './gridHelpers';

export type PricingRuleActions = {
  save: PropertyAction;
  setActive: PropertyAction;
  remove: PropertyAction;
  setLimits: PropertyAction;
};

type Preview = (ruleId: string, active: boolean) => Promise<{ nights: number; rows: PreviewRow[] } | null>;
type Plan = PricingRulesData['plans'][number];
type Sheetful = { kind: 'rule'; plan: Plan; rule: PricingRuleRow | null } | { kind: 'limits'; plan: Plan } | { kind: 'preview'; rule: PricingRuleRow } | null;

const th = 'px-4 py-2 font-medium';
const check = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

/** A signed percentage as shown: "+10 %", "−5 %". */
const signed = (percent: string) => `${percent.startsWith('-') ? '−' : '+'}${percent.replace(/^[-+]/, '')} %`;

/**
 * Dynamic pricing rules (Unit 12.3, FR-24.3): per base plan, rules by occupancy or days before the night that
 * add up to an adjustment on the price staff set, within the plan's limits. A rule starts off; its preview
 * shows what switching it on would change before it does. Derived plans follow their base plan.
 */
export function PricingRules(props: {
  data: PricingRulesData;
  property: PropertyRef;
  currency: string;
  actions: PricingRuleActions | null;
  preview: Preview;
  onChanged: () => void;
}) {
  const t = useTranslations('PricingRules');
  const [sheet, setSheet] = useState<Sheetful>(null);
  const [key, setKey] = useState('');
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [removing, startRemoving] = useTransition();
  const { data, actions } = props;

  const open = (next: NonNullable<Sheetful>) => {
    setKey(crypto.randomUUID());
    setNotice(null);
    setSheet(next);
  };
  const done = (text: string) => {
    setSheet(null);
    setNotice({ text, error: false });
    props.onChanged();
  };
  const typeName = (id: string | null) => (id === null ? t('all_types') : data.types.find(type => type.id === id)?.code ?? '');
  const condition = (rule: PricingRuleRow) => {
    if (rule.kind === 'occupancy') {
      return rule.min !== null && rule.max !== null
        ? t('when_occupancy_between', { min: rule.min, max: rule.max })
        : rule.min !== null ? t('when_occupancy_at_least', { min: rule.min }) : t('when_occupancy_below', { max: rule.max! });
    }
    return rule.min !== null && rule.max !== null
      ? t('when_lead_between', { min: rule.min, max: rule.max })
      : rule.min !== null ? t('when_lead_at_least', { min: rule.min }) : t('when_lead_up_to', { max: rule.max! });
  };
  const remove = (rule: PricingRuleRow) => {
    setNotice(null);
    startRemoving(async () => {
      const result = await actions!.remove({ ...props.property, input: { id: rule.id } });
      setConfirming(null);
      setNotice(result.ok ? { text: t('deleted', { name: rule.name }), error: false } : { text: t('error_generic'), error: true });
      props.onChanged();
    });
  };

  if (data.plans.length === 0) {
    return <EmptyState icon={TrendingUp} title={t('empty_title')} description={t('empty_body')} />;
  }

  return (
    <div className="space-y-8">
      <p
        role={notice?.error ? 'alert' : 'status'}
        className={notice
          ? cn('text-sm', notice.error && `text-destructive`)
          : `sr-only`}
      >
        {notice?.text}
      </p>

      {data.plans.map((plan) => {
        const rules = data.rules.filter(rule => rule.ratePlanId === plan.id);
        return (
          <section
            key={plan.id}
            aria-labelledby={`plan-${plan.id}`}
            className="space-y-3"
          >
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="space-y-1">
                <h2 id={`plan-${plan.id}`} className="text-base font-semibold">
                  <span className="num">{plan.code}</span>
                  <span className="ml-2 font-normal text-muted-foreground">{plan.name}</span>
                </h2>
                <p className="text-sm text-muted-foreground">
                  {t('limits_line', { floor: plan.floor === '' ? 'none' : plan.floor, ceiling: plan.ceiling === '' ? 'none' : plan.ceiling })}
                  {actions && (
                    <>
                      {' '}
                      <button
                        type="button"
                        className="
                          rounded-sm font-medium text-foreground underline
                          underline-offset-4 outline-none
                          focus-visible:ring-2 focus-visible:ring-ring
                        "
                        onClick={() => open({ kind: 'limits', plan })}
                        aria-label={t('edit_limits_label', { plan: plan.code })}
                      >
                        {t('edit_limits')}
                      </button>
                    </>
                  )}
                </p>
              </div>
              {actions && <Button size="sm" onClick={() => open({ kind: 'rule', plan, rule: null })} aria-label={t('add_rule_label', { plan: plan.code })}>{t('add_rule')}</Button>}
            </div>

            {rules.length === 0
              ? (
                  <p className="
                    rounded-md border bg-card px-4 py-6 text-sm
                    text-muted-foreground
                  "
                  >
                    {t('no_rules', { plan: plan.code })}
                  </p>
                )
              : (
                  <div className="overflow-x-auto rounded-md border bg-card">
                    <table className="w-full text-sm">
                      <caption className="sr-only">{t('rules_caption', { plan: plan.code })}</caption>
                      <thead className="text-left text-xs text-muted-foreground">
                        <tr className="border-b">
                          <th scope="col" className={th}>{t('col_rule')}</th>
                          <th
                            scope="col"
                            className={cn(th, `
                              hidden
                              md:table-cell
                            `)}
                          >
                            {t('col_when')}
                          </th>
                          <th scope="col" className={cn(th, 'text-right')}>{t('col_adjustment')}</th>
                          <th
                            scope="col"
                            className={cn(th, `
                              hidden
                              md:table-cell
                            `)}
                          >
                            {t('col_status')}
                          </th>
                          <th scope="col" className={th}>
                            <span className="sr-only">
                              {t('col_actions')}
                            </span>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {rules.map(rule => (
                          // An off rule reads quieter; its buttons keep full contrast so they never look disabled
                          <tr key={rule.id} className="align-top">
                            <td className={cn('px-4 py-2', !rule.isActive && `
                              text-muted-foreground
                            `)}
                            >
                              <span className="font-medium">{rule.name}</span>
                              <span className="
                                block text-xs text-muted-foreground
                              "
                              >
                                {typeName(rule.roomTypeId)}
                              </span>
                              {/* Below md the When and Status columns fold in here */}
                              <span className="
                                mt-1 block
                                md:hidden
                              "
                              >
                                {condition(rule)}
                              </span>
                              <StatusBadge
                                tone={rule.isActive ? 'ok' : 'neutral'}
                                className="
                                  mt-1
                                  md:hidden
                                "
                              >
                                {rule.isActive ? t('status_on') : t('status_off')}
                              </StatusBadge>
                            </td>
                            <td className={cn(`
                              hidden px-4 py-2
                              md:table-cell
                            `, !rule.isActive && `text-muted-foreground`)}
                            >
                              {condition(rule)}
                            </td>
                            <td className={cn(`
                              px-4 py-2 text-right num whitespace-nowrap
                            `, !rule.isActive && `text-muted-foreground`)}
                            >
                              {signed(rule.adjustment)}
                            </td>
                            <td className="
                              hidden px-4 py-2
                              md:table-cell
                            "
                            >
                              <StatusBadge tone={rule.isActive ? 'ok' : 'neutral'}>{rule.isActive ? t('status_on') : t('status_off')}</StatusBadge>
                            </td>
                            <td className="
                              px-2 py-1 text-right whitespace-nowrap
                            "
                            >
                              {actions && confirming !== rule.id && (
                                <span className="
                                  inline-flex flex-col items-end gap-1
                                  md:flex-row md:items-center
                                "
                                >
                                  <Button type="button" size="sm" variant="outline" onClick={() => open({ kind: 'preview', rule })} aria-label={t(rule.isActive ? 'switch_off_label' : 'switch_on_label', { name: rule.name })}>
                                    {rule.isActive ? t('switch_off') : t('switch_on')}
                                  </Button>
                                  <Button type="button" size="sm" variant="ghost" onClick={() => open({ kind: 'rule', plan, rule })} aria-label={t('edit_label', { name: rule.name })}>{t('edit')}</Button>
                                  <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(rule.id)} aria-label={t('delete_label', { name: rule.name })}>{t('delete')}</Button>
                                </span>
                              )}
                              {actions && confirming === rule.id && (
                                <span className="
                                  inline-flex flex-col items-end gap-1
                                  md:flex-row md:items-center
                                "
                                >
                                  <Button type="button" size="sm" variant="destructive" pending={removing} onClick={() => remove(rule)} aria-label={t('delete_confirm_label', { name: rule.name })}>{t('delete_confirm')}</Button>
                                  <Button type="button" size="sm" variant="ghost" disabled={removing} onClick={() => setConfirming(null)}>{t('keep')}</Button>
                                </span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
          </section>
        );
      })}

      <p className="max-w-prose text-xs text-muted-foreground">{t('legend')}</p>

      <Sheet open={sheet !== null} onOpenChange={next => !next && setSheet(null)}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {sheet?.kind === 'rule' && actions && (
            <RuleForm
              plan={sheet.plan}
              rule={sheet.rule}
              types={data.types}
              save={input => actions.save({ ...props.property, input, idempotencyKey: key })}
              onDone={(name, created, repriced) => done(created ? t('created', { name }) : t('saved', { name, count: repriced }))}
            />
          )}
          {sheet?.kind === 'limits' && actions && (
            <LimitsForm
              plan={sheet.plan}
              save={input => actions.setLimits({ ...props.property, input })}
              onDone={repriced => done(t('limits_saved', { plan: sheet.plan.code, count: repriced }))}
            />
          )}
          {sheet?.kind === 'preview' && actions && (
            <PreviewPanel
              rule={sheet.rule}
              typeName={typeName}
              condition={condition(sheet.rule)}
              currency={props.currency}
              preview={props.preview}
              setActive={active => actions.setActive({ ...props.property, input: { id: sheet.rule.id, active } })}
              onDone={(active, repriced) => done(t(active ? 'switched_on' : 'switched_off', { name: sheet.rule.name, count: repriced }))}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

/** Creates or edits a rule: what it looks at, the bounds, and how much it moves the price. */
function RuleForm(props: {
  plan: Plan;
  rule: PricingRuleRow | null;
  types: PricingRulesData['types'];
  save: (input: Record<string, unknown>) => ReturnType<PropertyAction>;
  onDone: (name: string, created: boolean, repriced: number) => void;
}) {
  const t = useTranslations('PricingRules');
  const { rule } = props;
  const [values, setValues] = useState(() => ({
    name: rule?.name ?? '',
    roomTypeId: rule?.roomTypeId ?? '',
    kind: rule?.kind ?? 'occupancy' as 'occupancy' | 'lead_time',
    min: rule?.min === null || rule?.min === undefined ? '' : String(rule.min),
    max: rule?.max === null || rule?.max === undefined ? '' : String(rule.max),
    direction: rule?.adjustment.startsWith('-') ? 'lower' as const : 'raise' as const,
    adjustment: rule?.adjustment.replace(/^[-+]/, '') ?? '',
  }));
  const explain: ExplainField = (field, reason) => {
    if (reason === 'derived') {
      return t('error_derived');
    }
    const messages: Record<string, string> = {
      name: t('error_name'),
      min: values.kind === 'occupancy' ? t('error_occupancy_bound') : t('error_lead_bound'),
      max: values.kind === 'occupancy' ? t('error_occupancy_bound') : t('error_lead_bound'),
      adjustment: t('error_adjustment'),
    };
    return messages[field];
  };
  const form = useActionForm(SavePricingRuleInput, props.save, result => props.onDone(values.name.trim(), rule === null, (result.data as { repriced: number }).repriced), { explain });
  const err = form.fieldErrors;
  const number = (value: string) => (value.trim() === '' ? null : /^\d+$/.test(value.trim()) ? Number.parseInt(value, 10) : -1);
  const occupancy = values.kind === 'occupancy';

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({
          id: rule?.id ?? null,
          ratePlanId: props.plan.id,
          roomTypeId: values.roomTypeId === '' ? null : values.roomTypeId,
          name: values.name,
          kind: values.kind,
          min: number(values.min),
          max: number(values.max),
          adjustment: `${values.direction === 'lower' ? '-' : ''}${values.adjustment.trim()}`,
        });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{rule ? t('edit_title') : t('add_title', { plan: props.plan.code })}</SheetTitle>
        <SheetDescription>{rule?.isActive ? t('edit_active_description') : t('add_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-5 px-5 py-4">
        <Field id="pr-name" label={t('field_name')} hint={t('name_hint')} error={err.name} required>
          <Input id="pr-name" value={values.name} maxLength={80} onChange={event => setValues(v => ({ ...v, name: event.target.value }))} {...describedBy('pr-name', err.name, true)} />
        </Field>
        <Field id="pr-type" label={t('field_room_type')}>
          <select id="pr-type" className={selectClass} value={values.roomTypeId} onChange={event => setValues(v => ({ ...v, roomTypeId: event.target.value }))}>
            <option value="">{t('all_types')}</option>
            {props.types.map(type => <option key={type.id} value={type.id}>{`${type.code} · ${type.name}`}</option>)}
          </select>
        </Field>
        <fieldset className="space-y-2">
          <legend className="mb-2 text-sm font-medium">{t('field_kind')}</legend>
          {(['occupancy', 'lead_time'] as const).map(kind => (
            <label key={kind} className="flex items-start gap-2 text-sm">
              <input type="radio" name="pr-kind" className={cn('mt-0.5', check)} checked={values.kind === kind} onChange={() => setValues(v => ({ ...v, kind, min: '', max: '' }))} />
              <span>
                {t(`kind_${kind}`)}
                <span className="block text-xs text-muted-foreground">{t(`kind_${kind}_hint`)}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div className="grid grid-cols-2 gap-3">
          <Field id="pr-min" label={occupancy ? t('field_occupancy_min') : t('field_lead_min')} error={err.min}>
            <div className="flex items-center gap-2">
              <Input
                id="pr-min"
                inputMode="numeric"
                className="w-20 text-right num"
                value={values.min}
                onChange={event => setValues(v => ({ ...v, min: event.target.value }))}
                {...describedBy('pr-min', err.min)}
              />
              <span aria-hidden="true" className="text-sm text-muted-foreground">{occupancy ? '%' : t('days')}</span>
            </div>
          </Field>
          <Field id="pr-max" label={occupancy ? t('field_occupancy_max') : t('field_lead_max')} error={err.max}>
            <div className="flex items-center gap-2">
              <Input
                id="pr-max"
                inputMode="numeric"
                className="w-20 text-right num"
                value={values.max}
                onChange={event => setValues(v => ({ ...v, max: event.target.value }))}
                {...describedBy('pr-max', err.max)}
              />
              <span aria-hidden="true" className="text-sm text-muted-foreground">{occupancy ? '%' : t('days')}</span>
            </div>
          </Field>
        </div>
        <p className="-mt-2 text-xs text-muted-foreground">{occupancy ? t('occupancy_hint') : t('lead_hint')}</p>
        <div className="space-y-1.5">
          <label htmlFor="pr-direction" className="block text-sm font-medium">{t('field_adjustment')}</label>
          <div className="grid grid-cols-[1fr_6rem_auto] items-center gap-2">
            <select id="pr-direction" className={selectClass} value={values.direction} onChange={event => setValues(v => ({ ...v, direction: event.target.value as 'raise' | 'lower' }))}>
              <option value="raise">{t('raise')}</option>
              <option value="lower">{t('lower')}</option>
            </select>
            <div>
              <label htmlFor="pr-adjustment" className="sr-only">{t('field_adjustment_value')}</label>
              <Input
                id="pr-adjustment"
                inputMode="decimal"
                className="text-right num"
                value={values.adjustment}
                onChange={event => setValues(v => ({ ...v, adjustment: event.target.value }))}
                {...describedBy('pr-adjustment', err.adjustment, true)}
              />
            </div>
            <span aria-hidden="true" className="text-sm text-muted-foreground">%</span>
          </div>
          {err.adjustment
            ? <p id="pr-adjustment-error" className="text-xs text-destructive">{err.adjustment}</p>
            : (
                <p
                  id="pr-adjustment-hint"
                  className="text-xs text-muted-foreground"
                >
                  {t('adjustment_hint')}
                </p>
              )}
        </div>
      </div>
      <div className="space-y-2 border-t px-5 py-4">
        <Button type="submit" className="w-full" pending={form.pending}>{rule ? t('save') : t('create')}</Button>
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
      </div>
    </form>
  );
}

/** How far the plan's prices may fall and rise under its rules. */
function LimitsForm(props: { plan: Plan; save: (input: Record<string, unknown>) => ReturnType<PropertyAction>; onDone: (repriced: number) => void }) {
  const t = useTranslations('PricingRules');
  const [values, setValues] = useState({ floor: props.plan.floor, ceiling: props.plan.ceiling });
  const form = useActionForm(SetPricingLimitsInput, props.save, result => props.onDone((result.data as { repriced: number }).repriced), {
    explain: field => (field === 'floor' ? t('error_floor') : field === 'ceiling' ? t('error_ceiling') : undefined),
  });
  const err = form.fieldErrors;

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ ratePlanId: props.plan.id, floor: values.floor.trim(), ceiling: values.ceiling.trim() });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('limits_title', { plan: props.plan.code })}</SheetTitle>
        <SheetDescription>{t('limits_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-5 px-5 py-4">
        <Field id="pl-floor" label={t('field_floor')} hint={t('floor_hint')} error={err.floor}>
          <div className="flex items-center gap-2">
            <Input
              id="pl-floor"
              inputMode="decimal"
              className="w-24 text-right num"
              value={values.floor}
              onChange={event => setValues(v => ({ ...v, floor: event.target.value }))}
              {...describedBy('pl-floor', err.floor, true)}
            />
            <span aria-hidden="true" className="text-sm text-muted-foreground">%</span>
          </div>
        </Field>
        <Field id="pl-ceiling" label={t('field_ceiling')} hint={t('ceiling_hint')} error={err.ceiling}>
          <div className="flex items-center gap-2">
            <Input
              id="pl-ceiling"
              inputMode="decimal"
              className="w-24 text-right num"
              value={values.ceiling}
              onChange={event => setValues(v => ({ ...v, ceiling: event.target.value }))}
              {...describedBy('pl-ceiling', err.ceiling, true)}
            />
            <span aria-hidden="true" className="text-sm text-muted-foreground">%</span>
          </div>
        </Field>
      </div>
      <div className="space-y-2 border-t px-5 py-4">
        <Button type="submit" className="w-full" pending={form.pending}>{t('save_limits')}</Button>
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
      </div>
    </form>
  );
}

/** What switching the rule on (or off) would change over the next nights, then the switch itself. */
function PreviewPanel(props: {
  rule: PricingRuleRow;
  typeName: (id: string | null) => string;
  condition: string;
  currency: string;
  preview: Preview;
  setActive: (active: boolean) => ReturnType<PropertyAction>;
  onDone: (active: boolean, repriced: number) => void;
}) {
  const t = useTranslations('PricingRules');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const next = !props.rule.isActive;
  const [result, setResult] = useState<{ nights: number; rows: PreviewRow[] } | null | 'loading'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const { preview } = props;
  const ruleId = props.rule.id;

  useEffect(() => {
    let live = true;
    void preview(ruleId, next).then((found) => {
      if (live) {
        setResult(found);
      }
    });
    return () => {
      live = false;
    };
  }, [preview, ruleId, next]);

  const money = (amount: string) => `${props.currency} ${gridAmount(amount, props.currency, locale)}`;
  const confirm = () => {
    setError(null);
    startTransition(async () => {
      const done = await props.setActive(next);
      if (done.ok) {
        props.onDone(next, (done.data as { repriced: number }).repriced);
      } else {
        setError(t('error_generic'));
      }
    });
  };

  return (
    <div className="flex min-h-full flex-col">
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{next ? t('preview_on_title', { name: props.rule.name }) : t('preview_off_title', { name: props.rule.name })}</SheetTitle>
        <SheetDescription>{`${props.condition} · ${props.typeName(props.rule.roomTypeId)} · ${signed(props.rule.adjustment)}`}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-3 px-5 py-4" aria-busy={result === 'loading'}>
        {result === 'loading' && <p className="text-sm text-muted-foreground">{t('preview_loading')}</p>}
        {result === null && <p role="alert" className="text-sm text-destructive">{t('error_generic')}</p>}
        {result !== 'loading' && result !== null && (
          <>
            <p className="text-sm">
              {result.rows.length === 0
                ? t('preview_none', { nights: result.nights })
                : t('preview_count', { count: result.rows.length, nights: result.nights })}
            </p>
            {result.rows.length > 0 && (
              <div className="max-h-[60vh] overflow-y-auto rounded-md border">
                <table className="w-full text-sm">
                  <caption className="sr-only">{t('preview_caption')}</caption>
                  <thead className="
                    sticky top-0 bg-card text-left text-xs text-muted-foreground
                  "
                  >
                    <tr className="border-b">
                      <th scope="col" className="px-3 py-2 font-medium">{t('col_night')}</th>
                      <th
                        scope="col"
                        className="px-3 py-2 text-right font-medium"
                      >
                        {t('col_occupancy')}
                      </th>
                      <th
                        scope="col"
                        className="px-3 py-2 text-right font-medium"
                      >
                        {t('col_price')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {result.rows.map(row => (
                      <tr key={`${row.night}|${row.roomType}`}>
                        <td className="px-3 py-1.5 whitespace-nowrap">
                          <span className="num">{formatAd(row.night, locale)}</span>
                          <span className="
                            ml-2 num text-xs text-muted-foreground
                          "
                          >
                            {row.roomType}
                          </span>
                        </td>
                        <td className="
                          px-3 py-1.5 text-right num whitespace-nowrap
                          text-muted-foreground
                        "
                        >
                          {`${row.occupancy} %`}
                          <span className="block text-xs">{t('days_ahead', { count: row.leadDays })}</span>
                        </td>
                        <td className="
                          px-3 py-1.5 text-right num whitespace-nowrap
                        "
                        >
                          {/* Strikethrough isn't announced: the words say which price is which */}
                          <span className="sr-only">{t('preview_from')}</span>
                          <span className="text-muted-foreground line-through">{money(row.before)}</span>
                          <span className="sr-only">{t('preview_to')}</span>
                          <span className="block font-medium">{money(row.after)}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
      <div className="space-y-2 border-t px-5 py-4">
        <Button type="button" className="w-full" variant={next ? 'default' : 'outline'} pending={pending} disabled={result === 'loading'} onClick={confirm}>
          {next ? t('confirm_on') : t('confirm_off')}
        </Button>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
    </div>
  );
}
