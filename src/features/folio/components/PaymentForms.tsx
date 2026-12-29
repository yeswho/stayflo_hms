'use client';

import type { FolioWindow, PostingView } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass, textareaClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { convertAt, formatMoney, toDecimalString, toMinor } from '@/utils/money';
import { MANUAL_METHODS, RecordPaymentInput, RefundInput } from '../model';
import { useMethodLabel } from './useMethodLabel';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type PropertyRef = { propertySlug: string; propertyId: string };
type Method = (typeof MANUAL_METHODS)[number];

const radio = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

/** Currencies a guest commonly pays cash in at a Nepali hotel, after the property's own. */
const FOREIGN_CASH = ['USD', 'INR', 'EUR', 'GBP', 'CNY', 'AUD', 'JPY'];

/** The converted amount for a preview, or null while the inputs aren't a valid amount and rate. */
function preview(amount: string, from: string, rate: string, to: string) {
  try {
    return convertAt(toMinor(amount, from), from, rate, to);
  } catch {
    return null;
  }
}

/**
 * Take a payment on a folio window (FR-11.1, Unit 4.4): cash, a card terminal slip, a bank transfer or
 * other. Cash may be in another currency, with the rate; the folio is credited the converted amount.
 */
export function PaymentForm(props: {
  window: FolioWindow;
  currency: string;
  property: PropertyRef;
  pay: PropertyAction;
  submissionKey: string;
  onDone: (amountMinor: string) => void;
}) {
  const t = useTranslations('Folio');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const methodLabel = useMethodLabel();
  const due = BigInt(props.window.balanceMinor);
  const [values, setValues] = useState(() => ({
    method: 'cash' as Method,
    amount: due > 0n ? toDecimalString(due, props.currency) : '',
    currency: props.currency,
    fxRate: '',
    reference: '',
    cardLast4: '',
  }));
  const foreign = values.method === 'cash' && values.currency !== props.currency;
  const converted = foreign ? preview(values.amount, values.currency, values.fxRate, props.currency) : null;
  const form = useActionForm(
    RecordPaymentInput,
    input => props.pay({ ...props.property, input, idempotencyKey: props.submissionKey }),
    result => props.onDone((result.data as { amountMinor: string }).amountMinor),
    {
      explain: (field, reason) => {
        if (field === 'amount') {
          return reason === 'decimals' ? t('error_amount_decimals') : t('error_amount');
        }
        if (field === 'fxRate') {
          return t('error_rate', { currency: values.currency, base: props.currency });
        }
        if (field === 'cardLast4') {
          return t('error_last4');
        }
        if (field === 'reference') {
          return t('error_reference');
        }
        if (field === 'currency') {
          return t('error_currency');
        }
        return undefined;
      },
      summary: errors => (errors.folioId ? t('error_closed') : undefined),
    },
  );
  const err = form.fieldErrors;
  const set = (patch: Partial<typeof values>) => setValues(v => ({ ...v, ...patch }));
  const referenceLabel = values.method === 'bank' ? t('reference_bank') : values.method === 'card_terminal' ? t('reference_card') : t('reference_other');

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({
          folioId: props.window.id,
          method: values.method,
          amount: values.amount,
          currency: values.method === 'cash' ? values.currency : props.currency,
          fxRate: foreign ? values.fxRate : '',
          reference: values.method === 'cash' ? '' : values.reference,
          cardLast4: values.method === 'card_terminal' ? values.cardLast4 : '',
        });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('pay_title')}</SheetTitle>
        <SheetDescription>
          {t('pay_description', { number: props.window.windowNo, payee: props.window.payeeName, balance: formatMoney(due, props.currency, locale) })}
        </SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('pay_method')}</legend>
          {MANUAL_METHODS.map(method => (
            <label key={method} className="flex items-center gap-2 text-sm">
              <input type="radio" name="method" className={radio} checked={values.method === method} onChange={() => set({ method })} />
              {methodLabel(method)}
            </label>
          ))}
        </fieldset>

        <div className="grid grid-cols-[1fr_7rem] gap-3">
          <Field id="p-amount" label={t('pay_amount')} error={err.amount}>
            <Input
              id="p-amount"
              inputMode="decimal"
              autoComplete="off"
              className="num"
              value={values.amount}
              onChange={event => set({ amount: event.target.value })}
              {...describedBy('p-amount', err.amount)}
            />
          </Field>
          <Field id="p-currency" label={t('pay_currency')} error={err.currency}>
            <select
              id="p-currency"
              className={selectClass}
              value={values.method === 'cash' ? values.currency : props.currency}
              disabled={values.method !== 'cash'}
              onChange={event => set({ currency: event.target.value })}
              {...describedBy('p-currency', err.currency)}
            >
              {[props.currency, ...FOREIGN_CASH.filter(c => c !== props.currency)].map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
        </div>

        {foreign && (
          <Field id="p-rate" label={t('pay_rate', { currency: values.currency, base: props.currency })} hint={t('pay_rate_hint')} error={err.fxRate}>
            <Input
              id="p-rate"
              inputMode="decimal"
              autoComplete="off"
              className="num"
              value={values.fxRate}
              onChange={event => set({ fxRate: event.target.value })}
              {...describedBy('p-rate', err.fxRate, true)}
            />
          </Field>
        )}
        {foreign && (
          <p className="text-sm text-muted-foreground tabular-nums" aria-live="polite">
            {converted === null ? t('pay_credited_pending') : t('pay_credited', { amount: formatMoney(converted, props.currency, locale) })}
          </p>
        )}

        {values.method === 'card_terminal' && (
          <Field id="p-last4" label={t('pay_last4')} hint={t('pay_last4_hint')} error={err.cardLast4}>
            <Input
              id="p-last4"
              inputMode="numeric"
              autoComplete="off"
              maxLength={4}
              className="w-24 num"
              value={values.cardLast4}
              onChange={event => set({ cardLast4: event.target.value })}
              {...describedBy('p-last4', err.cardLast4, true)}
            />
          </Field>
        )}
        {values.method !== 'cash' && (
          <Field id="p-reference" label={referenceLabel} error={err.reference}>
            <Input
              id="p-reference"
              autoComplete="off"
              maxLength={80}
              value={values.reference}
              onChange={event => set({ reference: event.target.value })}
              {...describedBy('p-reference', err.reference)}
            />
          </Field>
        )}
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{form.pending ? t('paying') : t('pay_submit')}</Button>
      </SheetFooter>
    </form>
  );
}

/**
 * Pay money back (FR-11.4, manual; Unit 4.4): against one payment, at most what is left of it, or from a
 * folio in credit. Always in the property's currency, with a reason.
 */
export function RefundForm(props: {
  window: FolioWindow;
  /** The payment line being refunded; null to refund the folio's credit. */
  posting: PostingView | null;
  currency: string;
  property: PropertyRef;
  refund: PropertyAction;
  /** Refund through the gateway the payment came from (Unit 4.5); null without payment.refund. */
  gatewayRefund?: PropertyAction | null;
  submissionKey: string;
  onDone: (amountMinor: string) => void;
}) {
  const t = useTranslations('Folio');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const methodLabel = useMethodLabel();
  const money = (minor: bigint) => formatMoney(minor, props.currency, locale);
  const paid = props.posting?.payment ?? null;
  // The gateways with a refund API (Units 4.5, 12.4); Fonepay payments go back by hand
  const gateway = paid && (paid.method === 'khalti' || paid.method === 'stripe' || paid.method === 'razorpay') ? paid.method : null;
  const viaGatewayPossible = gateway !== null && Boolean(props.gatewayRefund);
  const [viaGateway, setViaGateway] = useState(viaGatewayPossible);
  const left = paid ? -BigInt(props.posting!.amountMinor) - BigInt(paid.refundedMinor) : -BigInt(props.window.balanceMinor);
  const [values, setValues] = useState(() => ({
    method: (paid && (MANUAL_METHODS as readonly string[]).includes(paid.method) ? paid.method : 'cash') as Method,
    amount: left > 0n ? toDecimalString(left, props.currency) : '',
    reference: '',
    reason: '',
  }));
  const form = useActionForm(
    RefundInput,
    input => (viaGateway
      ? props.gatewayRefund!({ ...props.property, input: { folioId: input.folioId, paymentId: input.paymentId, amount: input.amount, reason: input.reason }, idempotencyKey: props.submissionKey })
      : props.refund({ ...props.property, input, idempotencyKey: props.submissionKey })),
    result => props.onDone((result.data as { amountMinor: string }).amountMinor),
    {
      explain: (field, reason) => {
        if (field === 'amount') {
          return reason === 'over_payment' || reason === 'over_credit'
            ? t('error_refund_over', { amount: money(left > 0n ? left : 0n) })
            : reason === 'decimals' ? t('error_amount_decimals') : t('error_amount');
        }
        return field === 'reason' ? t('error_reason') : undefined;
      },
      summary: errors => (errors.folioId
        ? t('error_closed')
        : errors.paymentId
          ? t('error_refund_payment')
          : errors.provider ? t(`${gateway ?? 'khalti'}_refund_refused`) : undefined),
    },
  );
  const err = form.fieldErrors;
  const set = (patch: Partial<typeof values>) => setValues(v => ({ ...v, ...patch }));

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ folioId: props.window.id, paymentId: paid?.id ?? null, method: values.method, amount: values.amount, reference: values.reference, reason: values.reason });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{paid ? t('refund_title') : t('refund_credit_title')}</SheetTitle>
        <SheetDescription>{paid ? t('refund_description') : t('refund_credit_description', { number: props.window.windowNo, payee: props.window.payeeName })}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4 text-sm">
        <dl className="divide-y rounded-md border bg-card">
          {paid && (
            <div className="grid grid-cols-[7rem_1fr] gap-3 px-4 py-2.5">
              <dt className="text-muted-foreground">{t('refund_payment')}</dt>
              <dd>
                {methodLabel(paid.method)}
                {' · '}
                <span className="num">{money(-BigInt(props.posting!.amountMinor))}</span>
              </dd>
            </div>
          )}
          <div className="grid grid-cols-[7rem_1fr] gap-3 px-4 py-2.5">
            <dt className="text-muted-foreground">{paid ? t('refund_left') : t('refund_credit')}</dt>
            <dd className="num font-medium">{money(left > 0n ? left : 0n)}</dd>
          </div>
        </dl>
        <Field id="f-amount" label={t('refund_amount')} error={err.amount}>
          <Input
            id="f-amount"
            inputMode="decimal"
            autoComplete="off"
            className="num"
            value={values.amount}
            onChange={event => set({ amount: event.target.value })}
            {...describedBy('f-amount', err.amount)}
          />
        </Field>
        {viaGatewayPossible && (
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className={`
                mt-0.5
                ${radio}
              `}
              checked={viaGateway}
              onChange={event => setViaGateway(event.target.checked)}
            />
            <span>
              {t(`refund_via_${gateway ?? 'khalti'}`)}
              <span className="block text-xs text-muted-foreground">{t(`refund_via_${gateway ?? 'khalti'}_hint`)}</span>
            </span>
          </label>
        )}
        {!viaGateway && (
          <Field id="f-method" label={t('refund_method')}>
            <select id="f-method" className={selectClass} value={values.method} onChange={event => set({ method: event.target.value as Method })}>
              {MANUAL_METHODS.map(method => <option key={method} value={method}>{methodLabel(method)}</option>)}
            </select>
          </Field>
        )}
        {!viaGateway && values.method !== 'cash' && (
          <Field id="f-reference" label={t('reference_other')} error={err.reference}>
            <Input id="f-reference" autoComplete="off" maxLength={80} value={values.reference} onChange={event => set({ reference: event.target.value })} {...describedBy('f-reference', err.reference)} />
          </Field>
        )}
        <Field id="f-reason" label={t('reason_label')} hint={t('refund_reason_hint')} error={err.reason}>
          <textarea id="f-reason" className={textareaClass} maxLength={300} value={values.reason} onChange={event => set({ reason: event.target.value })} {...describedBy('f-reason', err.reason, true)} />
        </Field>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending} disabled={left <= 0n}>{form.pending ? t('refunding') : t('refund_submit')}</Button>
      </SheetFooter>
    </form>
  );
}
