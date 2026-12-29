'use client';

import type { FolioWindow } from '../queries';
import type { IntentView } from '@/features/payments';
import type { ActionCall, ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, useTransition } from 'react';
import * as z from 'zod';
import { Field } from '@/components/form/Field';
import { describedBy } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { QrCode } from '@/components/qr/QrCode';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { formatMoney, toDecimalString, toMinor } from '@/utils/money';
import { formatInstant } from '@/utils/nepali-date';

// Asking a guest to pay through a gateway: a Khalti link for their phone (FR-11.2, Unit 4.5) or a Fonepay
// QR to scan off the screen (FR-11.3, Unit 4.6), and its status. The server checks everything again; this
// schema only catches typos before the round trip.

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type PropertyRef = { propertySlug: string; propertyId: string };
type Provider = 'khalti' | 'fonepay' | 'stripe' | 'razorpay';
type Created = { id: string; provider: Provider; paymentUrl: string | null; qrPayload: string | null; expiresAt: string; amountMinor: string };
type Settled = { status: IntentView['status'] };

const CollectInput = z.object({ folioId: z.uuid(), provider: z.enum(['khalti', 'fonepay', 'stripe', 'razorpay']), amount: z.string().trim().regex(/^\d{1,12}(?:\.\d{1,3})?$/) });

/** While a Fonepay QR is on screen, how often the sheet asks whether it was paid. */
const POLL_MS = 5000;

/** Asks the gateway and shows the result in words, for the sheet and the waiting list. */
function useIntentCheck(props: { property: PropertyRef; check: PropertyAction }) {
  const [pending, start] = useTransition();
  const [status, setStatus] = useState<IntentView['status'] | 'error' | null>(null);
  const run = (intentId: string, onSettled?: (status: IntentView['status']) => void) =>
    start(async () => {
      const result = await props.check({ ...props.property, input: { intentId }, idempotencyKey: crypto.randomUUID() });
      if (!result.ok) {
        setStatus('error');
        return;
      }
      const next = (result.data as Settled).status;
      setStatus(next);
      onSettled?.(next);
    });
  return { pending, status, run };
}

/** A copy button that says it copied, for the payment link. */
function CopyLink(props: { url: string }) {
  const t = useTranslations('Folio');
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={async () => {
        await navigator.clipboard.writeText(props.url);
        setCopied(true);
      }}
    >
      {copied ? t('gateway_copied') : t('gateway_copy')}
    </Button>
  );
}

export function GatewayCollectForm(props: {
  provider: Provider;
  window: FolioWindow;
  currency: string;
  property: PropertyRef;
  create: PropertyAction;
  check: PropertyAction;
  submissionKey: string;
  onPaid: (amountMinor: string) => void;
}) {
  const t = useTranslations('Folio');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const due = BigInt(props.window.balanceMinor);
  const [amount, setAmount] = useState(() => (due > 0n ? toDecimalString(due, props.currency) : ''));
  const [created, setCreated] = useState<Created | null>(null);
  const check = useIntentCheck(props);
  const provider = props.provider;
  const form = useActionForm(
    CollectInput,
    input => props.create({ ...props.property, input, idempotencyKey: props.submissionKey }),
    result => setCreated(result.data as Created),
    {
      explain: (field, reason, detail) => (field === 'amount'
        ? reason === 'minimum' ? t(`${provider}_minimum`, { amount: formatMoney(toMinor(detail.amount?.[1] ?? '10', props.currency), props.currency, locale) }) : t('error_amount')
        : undefined),
      summary: (errors) => {
        const reason = errors.provider?.[0];
        return reason === 'unauthorized'
          ? t(`${provider}_unauthorized`)
          : reason === 'unavailable'
            ? t(`${provider}_unavailable`)
            : reason === 'not_configured' || reason === 'no_encryption' ? t(`${provider}_not_configured`) : errors.folioId ? t('error_closed') : undefined;
      },
    },
  );

  // A QR on screen is watched: ask every few seconds until it's paid, refused or lapsed, or the sheet closes
  const watching = created?.provider === 'fonepay' && (check.status === null || check.status === 'pending' || check.status === 'error');
  const tickRef = useRef(() => {});
  useEffect(() => {
    tickRef.current = () => {
      if (!created || check.pending) {
        return;
      }
      check.run(created.id, status => status === 'succeeded' && props.onPaid(created.amountMinor));
    };
  });
  useEffect(() => {
    if (!watching || !created) {
      return;
    }
    const stopAt = new Date(created.expiresAt).getTime() + 60_000;
    const timer = setInterval(() => (Date.now() > stopAt ? clearInterval(timer) : tickRef.current()), POLL_MS);
    return () => clearInterval(timer);
  }, [watching, created]);

  if (created) {
    // Shown only after the link is made, in the browser: its own time zone is the reader's
    const expires = formatInstant(created.expiresAt, locale, Intl.DateTimeFormat().resolvedOptions().timeZone, 'time');
    const amount = formatMoney(BigInt(created.amountMinor), props.currency, locale);
    const said = check.status === 'pending' || (watching && check.status === null)
      ? t(watching ? 'fonepay_waiting' : 'gateway_not_yet')
      : check.status === 'failed' ? t('gateway_failed') : check.status === 'expired' ? t(`${provider}_expired`) : check.status === 'error' ? t(`${provider}_unavailable`) : null;
    return (
      <div className="flex min-h-full flex-col">
        <SheetHeader className="px-5 pt-5">
          <SheetTitle>{t(`${provider}_ready_title`)}</SheetTitle>
          <SheetDescription>{t(`${provider}_ready_description`)}</SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-4 px-5 py-4 text-sm">
          <p className="num text-2xl font-semibold">{amount}</p>
          {created.qrPayload && (
            <figure className="space-y-2">
              <QrCode
                value={created.qrPayload}
                label={t('fonepay_qr_label', { amount })}
                className="
                  mx-auto aspect-square w-full max-w-72 rounded-md border
                "
              />
              <figcaption className="text-center text-xs text-muted-foreground">{t('gateway_expires', { time: expires })}</figcaption>
            </figure>
          )}
          {created.paymentUrl && (
            <>
              <Field id="k-link" label={t('khalti_link')} hint={t('gateway_expires', { time: expires })}>
                <Input id="k-link" readOnly className="num text-xs" value={created.paymentUrl} onFocus={event => event.target.select()} {...describedBy('k-link', undefined, true)} />
              </Field>
              <div className="flex gap-2">
                <CopyLink url={created.paymentUrl} />
                <Button asChild variant="outline" size="sm">
                  <a href={created.paymentUrl} target="_blank" rel="noopener noreferrer">{t('khalti_open')}</a>
                </Button>
              </div>
              <details className="group">
                <summary className="
                  cursor-pointer text-muted-foreground select-none
                "
                >
                  {t('khalti_show_qr')}
                </summary>
                <QrCode
                  value={created.paymentUrl}
                  label={t('link_qr_label', { provider: t(`method_${provider}`), amount })}
                  className="
                    mt-2 aspect-square w-full max-w-56 rounded-md border
                  "
                />
              </details>
            </>
          )}
          <p className="text-muted-foreground">{t(`${provider}_auto`)}</p>
          <p role="status" className={said ? '' : 'sr-only'}>{said}</p>
        </div>
        <SheetFooter className="border-t px-5 py-4">
          <Button type="button" variant={watching ? 'outline' : 'default'} pending={check.pending} onClick={() => check.run(created.id, status => status === 'succeeded' && props.onPaid(created.amountMinor))}>
            {check.pending ? t('gateway_checking') : t('gateway_check')}
          </Button>
        </SheetFooter>
      </div>
    );
  }

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ folioId: props.window.id, provider, amount });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t(`collect_${provider}`)}</SheetTitle>
        <SheetDescription>{t('pay_description', { number: props.window.windowNo, payee: props.window.payeeName, balance: formatMoney(due, props.currency, locale) })}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        <Field id="k-amount" label={t('pay_amount')} hint={t(`${provider}_amount_hint`)} error={form.fieldErrors.amount}>
          <Input
            id="k-amount"
            inputMode="decimal"
            autoComplete="off"
            className="num"
            value={amount}
            onChange={event => setAmount(event.target.value)}
            {...describedBy('k-amount', form.fieldErrors.amount, true)}
          />
        </Field>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{form.pending ? t('gateway_creating') : t(`${provider}_create`)}</Button>
      </SheetFooter>
    </form>
  );
}

/** A window's gateway requests: waiting ones with their link and a check, and the day's settled ones. */
export function IntentList(props: {
  intents: IntentView[];
  currency: string;
  property: PropertyRef;
  check: PropertyAction | null;
  onSettled: () => void;
}) {
  const t = useTranslations('Folio');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const check = useIntentCheck({ property: props.property, check: props.check ?? (async () => ({ ok: false }) as ActionResult<unknown>) });
  const [checking, setChecking] = useState<string | null>(null);
  if (props.intents.length === 0) {
    return null;
  }
  const word = (intent: IntentView) => ({
    created: t('intent_pending'),
    pending: t('intent_pending'),
    succeeded: t('intent_succeeded'),
    failed: intent.failure === 'amount_mismatch' ? t('intent_mismatch') : t('intent_failed'),
    expired: t('intent_expired'),
    refunded: t('intent_refunded'),
  })[intent.status];

  return (
    <section
      aria-labelledby="intents-heading"
      className="
        border-t px-3 py-2
        sm:px-4
      "
    >
      <h3
        id="intents-heading"
        className="text-xs font-medium text-muted-foreground"
      >
        {t('intents_heading')}
      </h3>
      <ul className="divide-y">
        {props.intents.map(intent => (
          <li
            key={intent.id}
            className="
              flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-1.5
              text-sm
            "
          >
            <span>
              {t('intent_line', { provider: t(`method_${intent.provider}`), amount: formatMoney(BigInt(intent.amountMinor), props.currency, locale) })}
              <span className={intent.status === 'failed' && intent.failure === 'amount_mismatch'
                ? `ml-2 text-xs text-destructive`
                : `ml-2 text-xs text-muted-foreground`}
              >
                {word(intent)}
                {intent.testMode && ` · ${t('intent_test')}`}
              </span>
            </span>
            {intent.status === 'pending' && (
              <span className="flex gap-1">
                {intent.paymentUrl && <CopyLink url={intent.paymentUrl} />}
                {props.check && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    pending={check.pending}
                    aria-label={t('gateway_check_aria', { provider: t(`method_${intent.provider}`), amount: formatMoney(BigInt(intent.amountMinor), props.currency, locale) })}
                    onClick={() => {
                      setChecking(intent.id);
                      check.run(intent.id, status => status !== 'pending' && props.onSettled());
                    }}
                  >
                    {check.pending && checking === intent.id ? t('gateway_checking') : t('gateway_check')}
                  </Button>
                )}
              </span>
            )}
          </li>
        ))}
      </ul>
      <p role="status" className="sr-only">{checking && check.status === 'pending' ? t('gateway_not_yet') : ''}</p>
    </section>
  );
}
