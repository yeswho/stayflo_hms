'use client';

import type { FolioWindow, PostableCharge, RoutingRuleView } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { formatAd } from '@/utils/nepali-date';
import { AddRoutingRuleInput } from '../model';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type Props = {
  reservationId: string;
  rules: RoutingRuleView[];
  windows: FolioWindow[];
  charges: PostableCharge[];
  property: { propertySlug: string; propertyId: string };
  can: boolean;
  addRule: PropertyAction | null;
  removeRule: PropertyAction | null;
};

const check = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;
const CATEGORIES = ['room', 'fnb', 'misc'] as const;

/**
 * A reservation's routing rules (FR-10.3, Unit 4.3): which charges aimed at window 1 land on another
 * window, and when. Most specific first, as they are applied: a charge code, then a category, then all.
 * Rules are configuration: added in a side sheet and removed in place.
 */
export function RoutingRules(props: Props) {
  const t = useTranslations('Folio');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [removing, startRemoving] = useTransition();
  const categoryWord = { room: t('category_room'), fnb: t('category_fnb'), misc: t('category_misc') } as Record<string, string>;
  const targets = props.windows.filter(w => w.windowNo > 1 && w.status === 'open');
  const matchWords = (rule: RoutingRuleView) => (rule.match.kind === 'all'
    ? t('match_all')
    : rule.match.kind === 'category'
      ? (categoryWord[rule.match.category] ?? rule.match.category)
      : `${rule.match.code} · ${rule.match.name}`);
  const when = (rule: RoutingRuleView) => (rule.validFrom && rule.validTo
    ? t('when_between', { from: formatAd(rule.validFrom, locale), to: formatAd(rule.validTo, locale) })
    : rule.validFrom
      ? t('when_from', { from: formatAd(rule.validFrom, locale) })
      : rule.validTo ? t('when_until', { to: formatAd(rule.validTo, locale) }) : t('when_always'));
  const remove = (rule: RoutingRuleView) => {
    if (!props.removeRule) {
      return;
    }
    const removeRule = props.removeRule;
    setNotice(null);
    setError(null);
    startRemoving(async () => {
      const result = await removeRule({ ...props.property, input: { id: rule.id }, idempotencyKey: crypto.randomUUID() });
      if (result.ok) {
        setNotice(t('rule_removed', { match: matchWords(rule) }));
        router.refresh();
      } else {
        setError(t('error_generic'));
      }
    });
  };

  if (props.rules.length === 0 && (!props.can || targets.length === 0)) {
    return null;
  }
  return (
    <section aria-labelledby="routing-heading" className="space-y-2 pt-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="routing-heading" className="text-sm font-semibold">{t('routing_title')}</h3>
        {props.can && targets.length > 0 && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setKey(crypto.randomUUID());
              setNotice(null);
              setOpen(true);
            }}
          >
            {t('add_rule')}
          </Button>
        )}
      </div>
      <p role="status" className={notice ? 'text-sm' : 'sr-only'}>{notice}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {props.rules.length === 0
        ? <p className="text-sm text-muted-foreground">{t('routing_empty')}</p>
        : (
            <ul className="divide-y rounded-md border bg-card text-sm">
              {props.rules.map(rule => (
                <li
                  key={rule.id}
                  className="
                    flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2
                  "
                >
                  <span className="font-medium">{matchWords(rule)}</span>
                  <span aria-hidden="true" className="text-muted-foreground">→</span>
                  <span>
                    {t('window', { number: rule.targetWindowNo })}
                    <span className="ml-2 text-muted-foreground">{rule.targetPayee}</span>
                  </span>
                  <span className="num text-xs text-muted-foreground">{when(rule)}</span>
                  {props.can && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="ml-auto"
                      disabled={removing}
                      aria-label={t('remove_rule_aria', { match: matchWords(rule) })}
                      onClick={() => remove(rule)}
                    >
                      {t('remove_rule')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {open && props.addRule && (
            <RuleForm
              {...props}
              addRule={props.addRule}
              targets={targets}
              submissionKey={key}
              onDone={(words) => {
                setOpen(false);
                setNotice(t('rule_added', { match: words }));
                router.refresh();
              }}
              categoryWord={categoryWord}
            />
          )}
        </SheetContent>
      </Sheet>
    </section>
  );
}

function RuleForm(props: Props & { addRule: PropertyAction; targets: FolioWindow[]; submissionKey: string; onDone: (match: string) => void; categoryWord: Record<string, string> }) {
  const t = useTranslations('Folio');
  const [values, setValues] = useState(() => ({
    kind: 'category' as 'all' | 'category' | 'code',
    category: 'room' as (typeof CATEGORIES)[number],
    chargeCodeId: props.charges[0]?.id ?? '',
    targetFolioId: props.targets[0]?.id ?? '',
    validFrom: '',
    validTo: '',
  }));
  const code = props.charges.find(c => c.id === values.chargeCodeId);
  const words = values.kind === 'all' ? t('match_all') : values.kind === 'category' ? (props.categoryWord[values.category] ?? '') : `${code?.code ?? ''} · ${code?.name ?? ''}`;
  const form = useActionForm(
    AddRoutingRuleInput,
    input => props.addRule({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(words),
    {
      explain: field => (field === 'validTo' ? t('error_rule_dates') : field === 'targetFolioId' ? t('error_rule_target') : undefined),
      summary: errors => (errors.match?.[0] === 'overlap' ? t('error_rule_overlap') : undefined),
    },
  );
  const err = form.fieldErrors;
  const kinds = [['category', t('match_category')], ['code', t('match_code')], ['all', t('match_all')]] as const;

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({
          reservationId: props.reservationId,
          match: values.kind === 'all' ? { kind: 'all' } : values.kind === 'category' ? { kind: 'category', category: values.category } : { kind: 'code', chargeCodeId: values.chargeCodeId },
          targetFolioId: values.targetFolioId,
          validFrom: values.validFrom,
          validTo: values.validTo,
        });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('rule_title')}</SheetTitle>
        <SheetDescription>{t('rule_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('rule_match')}</legend>
          {kinds.map(([kind, label]) => (
            <label key={kind} className="flex items-center gap-2 text-sm">
              <input type="radio" name="kind" className={check} checked={values.kind === kind} onChange={() => setValues(v => ({ ...v, kind }))} />
              {label}
            </label>
          ))}
        </fieldset>
        {values.kind === 'category' && (
          <Field id="rr-category" label={t('rule_category')}>
            <select id="rr-category" className={selectClass} value={values.category} onChange={event => setValues(v => ({ ...v, category: event.target.value as (typeof CATEGORIES)[number] }))}>
              {CATEGORIES.map(c => <option key={c} value={c}>{props.categoryWord[c]}</option>)}
            </select>
          </Field>
        )}
        {values.kind === 'code' && (
          <Field id="rr-code" label={t('charge_code')} error={err['match.chargeCodeId']}>
            <select id="rr-code" className={selectClass} value={values.chargeCodeId} onChange={event => setValues(v => ({ ...v, chargeCodeId: event.target.value }))} {...describedBy('rr-code', err['match.chargeCodeId'])}>
              {props.charges.map(c => <option key={c.id} value={c.id}>{`${c.code} · ${c.name}`}</option>)}
            </select>
          </Field>
        )}
        <Field id="rr-target" label={t('rule_target')} error={err.targetFolioId}>
          <select id="rr-target" className={selectClass} value={values.targetFolioId} onChange={event => setValues(v => ({ ...v, targetFolioId: event.target.value }))} {...describedBy('rr-target', err.targetFolioId)}>
            {props.targets.map(w => <option key={w.id} value={w.id}>{`${t('window', { number: w.windowNo })} · ${w.payeeName}`}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field id="rr-from" label={t('rule_from')} error={err.validFrom}>
            <Input id="rr-from" type="date" className="num" value={values.validFrom} onChange={event => setValues(v => ({ ...v, validFrom: event.target.value }))} />
          </Field>
          <Field id="rr-to" label={t('rule_to')} hint={t('rule_to_hint')} error={err.validTo}>
            <Input id="rr-to" type="date" className="num" value={values.validTo} onChange={event => setValues(v => ({ ...v, validTo: event.target.value }))} {...describedBy('rr-to', err.validTo, true)} />
          </Field>
        </div>
        <p className="text-xs text-muted-foreground">{t('rule_dates_hint')}</p>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" disabled={form.pending}>{form.pending ? t('saving') : t('confirm_rule')}</Button>
      </SheetFooter>
    </form>
  );
}
