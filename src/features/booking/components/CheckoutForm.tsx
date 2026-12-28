'use client';

import type { BookingStay, PaymentMethod } from '../model';
import type { ActionResult } from '@/server/action';
import { useTranslations } from 'next-intl';
import { useRef, useState, useTransition } from 'react';
import { cn } from '@/utils/Helpers';
import { CheckoutInput, HOLD_MINUTES } from '../model';

// The website's checkout form (Unit 10.3): the guest's details, how they pay, and their consent to the price
// and the plan's policy. Checked with the server's own schema first, so each field gets its message; then
// the guest action books the stay and the browser goes where it says (the gateway, or the booking's page).

type Call = { token: string; input: unknown; idempotencyKey?: string };
export type CheckoutCall = (call: Call) => Promise<ActionResult<{ confirmationNo: string; next: string }>>;

type Values = { firstName: string; lastName: string; email: string; phone: string; requests: string; payment: PaymentMethod | ''; accept: boolean };
type Field = keyof Values;

const field = `
  min-h-11 w-full border border-(--site-line) bg-(--site-ground) px-3 text-base text-(--site-ink)
  aria-invalid:border-(--site-error)
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--site-focus)
`;
const label = 'text-sm/5 font-medium text-(--site-ink)';
const errorText = 'text-sm/5 text-(--site-error)';

export function CheckoutForm(props: {
  /** The site's address: the guest action's token. */
  site: string;
  language: 'en' | 'ne';
  stay: BookingStay;
  payment: PaymentMethod[];
  /** The total, formatted, for the button. */
  total: string;
  book: CheckoutCall;
  /** Where the browser goes after booking; tests replace it. */
  navigate?: (url: string) => void;
}) {
  const t = useTranslations('SiteBooking');
  const [values, setValues] = useState<Values>({ firstName: '', lastName: '', email: '', phone: '', requests: '', payment: props.payment.length === 1 ? props.payment[0]! : '', accept: false });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // One key per form: a second press, or a retry after a dropped answer, books once
  const keyRef = useRef<string | null>(null);

  const set = <K extends Field>(name: K, value: Values[K]) => setValues(current => ({ ...current, [name]: value }));
  const message = (name: Field, code: string | undefined) => {
    if (!code) {
      return undefined;
    }
    if (name === 'accept') {
      return t('error_accept');
    }
    if (name === 'payment') {
      return code === 'unavailable' ? t('error_payment_unavailable') : t('error_payment');
    }
    return code === 'too_long' ? t('error_too_long') : code === 'email' ? t('error_email') : code === 'phone' ? t('error_phone') : t('error_required');
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setFailure(null);
    const input = { ...values, payment: values.payment || undefined, accept: values.accept || undefined, stay: props.stay, language: props.language };
    const parsed = CheckoutInput.safeParse(input);
    if (!parsed.success) {
      const found: Partial<Record<Field, string>> = {};
      for (const issue of parsed.error.issues) {
        const name = issue.path[0] as Field;
        found[name] ??= message(name, issue.message);
      }
      setErrors(found);
      const first = (['firstName', 'lastName', 'email', 'phone', 'requests', 'payment', 'accept'] as Field[]).find(name => found[name]);
      document.getElementById(`checkout-${first}`)?.focus();
      return;
    }
    setErrors({});
    keyRef.current ??= crypto.randomUUID();
    start(async () => {
      const result = await props.book({ token: props.site, input: parsed.data, idempotencyKey: keyRef.current! });
      if (result.ok) {
        (props.navigate ?? (url => window.location.assign(url)))(result.data.next);
        return;
      }
      const fields = result.error.fieldErrors ?? {};
      if (result.error.code === 'VALIDATION_ERROR' && fields.payment) {
        setErrors({ payment: message('payment', fields.payment[0]) });
        return;
      }
      // Anything else ends this attempt: a new press is a new booking
      keyRef.current = null;
      setFailure(result.error.code === 'NO_AVAILABILITY' || fields.roomTypeId?.[0] === 'sold_out'
        ? t('error_sold_out')
        : result.error.code === 'CONFLICT' && fields.ratePlanId
          ? t('error_rate_gone')
          : result.error.code === 'RATE_LIMITED'
            ? t('error_rate_limited', { seconds: Number(fields.retryAfter?.[0] ?? 60) })
            : t('error_generic'));
    });
  };

  const described = (name: Field, hint?: boolean) => ({
    'aria-invalid': errors[name] ? true : undefined,
    'aria-describedby': [errors[name] && `checkout-${name}-error`, hint && `checkout-${name}-hint`].filter(Boolean).join(' ') || undefined,
  });
  const text = (name: 'firstName' | 'lastName' | 'email' | 'phone', type: string, autoComplete: string) => (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={`checkout-${name}`} className={label}>{t(`field_${name}`)}</label>
      <input
        id={`checkout-${name}`}
        type={type}
        autoComplete={autoComplete}
        inputMode={name === 'phone' ? 'tel' : name === 'email' ? 'email' : undefined}
        value={values[name]}
        onChange={event => set(name, event.target.value)}
        className={cn(field, (name === 'phone' || name === 'email') && `
          tabular-nums
        `)}
        {...described(name, name === 'phone')}
      />
      {name === 'phone' && (
        <p
          id="checkout-phone-hint"
          className="text-sm/5 text-(--site-muted)"
        >
          {t('field_phone_hint')}
        </p>
      )}
      {errors[name] && <p id={`checkout-${name}-error`} className={errorText}>{errors[name]}</p>}
    </div>
  );

  const online = values.payment !== '' && values.payment !== 'hotel';
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-8">
      <fieldset className="flex flex-col gap-5">
        <legend className="mb-5 site-display text-2xl/tight text-(--site-ink)">{t('details_title')}</legend>
        <div className="
          grid gap-5
          sm:grid-cols-2
        "
        >
          {text('firstName', 'text', 'given-name')}
          {text('lastName', 'text', 'family-name')}
        </div>
        {text('email', 'email', 'email')}
        {text('phone', 'tel', 'tel')}
        <div className="flex flex-col gap-1.5">
          <label htmlFor="checkout-requests" className={label}>{t('field_requests')}</label>
          <textarea
            id="checkout-requests"
            rows={3}
            maxLength={500}
            value={values.requests}
            onChange={event => set('requests', event.target.value)}
            className={cn(field, 'py-2.5')}
            {...described('requests', true)}
          />
          <p
            id="checkout-requests-hint"
            className="text-sm/5 text-(--site-muted)"
          >
            {t('field_requests_hint')}
          </p>
          {errors.requests && <p id="checkout-requests-error" className={errorText}>{errors.requests}</p>}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-3" {...described('payment')} id="checkout-payment" tabIndex={-1}>
        <legend className="mb-2 site-display text-2xl/tight text-(--site-ink)">{t('payment_title')}</legend>
        <ul className="border-t border-(--site-line)">
          {props.payment.map(method => (
            <li key={method} className="border-b border-(--site-line)">
              <label className="
                flex min-h-14 cursor-pointer items-center gap-3 py-3
              "
              >
                <input
                  type="radio"
                  name="payment"
                  value={method}
                  checked={values.payment === method}
                  onChange={() => set('payment', method)}
                  className="
                    size-4 accent-(--site-ink)
                    focus-visible:outline-2 focus-visible:outline-offset-2
                    focus-visible:outline-(--site-focus)
                  "
                />
                <span className="flex flex-col">
                  <span className="text-base/6 text-(--site-ink)">{t(`pay_${method}`)}</span>
                  <span className="text-sm/5 text-(--site-muted)">{t(`pay_${method}_hint`)}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
        {errors.payment && <p id="checkout-payment-error" className={errorText}>{errors.payment}</p>}
      </fieldset>

      <div className="flex flex-col gap-1.5">
        <label className="
          flex cursor-pointer items-start gap-3 text-base/6 text-(--site-ink)
        "
        >
          <input
            id="checkout-accept"
            type="checkbox"
            checked={values.accept}
            onChange={event => set('accept', event.target.checked)}
            className="
              mt-1 size-4 shrink-0 accent-(--site-ink)
              focus-visible:outline-2 focus-visible:outline-offset-2
              focus-visible:outline-(--site-focus)
            "
            {...described('accept')}
          />
          {t('accept')}
        </label>
        {errors.accept && <p id="checkout-accept-error" className={errorText}>{errors.accept}</p>}
      </div>

      <div className="flex flex-col gap-3">
        <button
          type="submit"
          disabled={pending}
          className="
            inline-flex min-h-12 items-center justify-center bg-(--site-accent)
            px-6 text-base font-medium text-(--site-on-accent)
            transition-[background-color,transform] duration-150 ease-out
            hover:bg-(--site-ink)
            focus-visible:outline-2 focus-visible:outline-offset-2
            focus-visible:outline-(--site-focus)
            active:scale-[0.98]
            disabled:cursor-progress disabled:opacity-70
            sm:self-start
          "
        >
          {pending ? t('submitting') : online ? t('submit_pay', { amount: props.total }) : t('submit_book')}
        </button>
        <p className="text-sm/5 text-(--site-muted)">{online ? t('hold_note', { minutes: HOLD_MINUTES }) : t('hotel_note')}</p>
        <p aria-live="polite" className={errorText}>{failure}</p>
      </div>
    </form>
  );
}
