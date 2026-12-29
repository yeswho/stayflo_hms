'use client';

import type { ActionResult } from '@/server/action';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { QrCode } from '@/components/qr/QrCode';
import { cn } from '@/utils/Helpers';

// What a guest can do on their booking's page (Unit 10.3): finish paying while the room is held (the gateway's
// page, a Fonepay QR code, or a new payment), ask whether a payment went through, and cancel. Every call
// answers with the page reloaded, so the server's state is what the guest sees.

type Call = { token: string; input: unknown };
type Online = 'khalti' | 'fonepay' | 'stripe' | 'razorpay' | 'fake';

export type BookingCalls = {
  cancel: (call: Call) => Promise<ActionResult<{ status: 'released' | 'cancelled'; feeMinor: string }>>;
  pay: (call: Call) => Promise<ActionResult<{ next: string }>>;
  check: (call: Call) => Promise<ActionResult<{ paid: boolean; confirmed: boolean }>>;
};

const solid = `
  inline-flex min-h-11 items-center justify-center bg-(--site-accent) px-6 text-base font-medium text-(--site-on-accent)
  transition-[background-color,transform] duration-150 ease-out
  hover:bg-(--site-ink)
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--site-focus)
  active:scale-[0.98]
  disabled:cursor-progress disabled:opacity-70
`;
const line = `
  inline-flex min-h-11 items-center justify-center border border-(--site-ink) px-6 text-base text-(--site-ink)
  transition-[background-color,color,transform] duration-150 ease-out
  hover:bg-(--site-ink) hover:text-(--site-ground)
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--site-focus)
  active:scale-[0.98]
  disabled:cursor-progress disabled:opacity-70
`;

export function BookingActions(props: {
  /** `<site>/<link>`: the guest action's token. */
  token: string;
  version: number;
  held: boolean;
  payment: { provider: Online; paymentUrl: string | null; qrPayload: string | null } | null;
  payWith: Online[];
  /** Cancelling now: its fee, formatted ('' when free). Null when it can't be cancelled here. */
  cancel: { fee: string } | null;
  /** The amount due, formatted, for the QR code's label. */
  due: string;
  calls: BookingCalls;
}) {
  const t = useTranslations('SiteBooking');
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const failed = (code: string, fields?: Record<string, string[]>) => setMessage(code === 'RATE_LIMITED'
    ? t('error_rate_limited', { seconds: Number(fields?.retryAfter?.[0] ?? 60) })
    : code === 'VERSION_CONFLICT' ? t('error_changed') : code === 'CONFLICT' ? t('error_not_now') : t('error_generic'));

  const run = <T,>(call: () => Promise<ActionResult<T>>, done: (data: T) => void) => {
    setMessage(null);
    start(async () => {
      const result = await call();
      if (!result.ok) {
        failed(result.error.code, result.error.fieldErrors);
        return;
      }
      done(result.data);
    });
  };

  const reload = () => window.location.reload();
  const pay = (provider: Online) => run(() => props.calls.pay({ token: props.token, input: { payment: provider } }), data => window.location.assign(data.next));
  const check = () => run(() => props.calls.check({ token: props.token, input: {} }), data => (data.confirmed || data.paid ? reload() : setMessage(t('check_not_yet'))));
  const cancel = () => run(() => props.calls.cancel({ token: props.token, input: { version: props.version } }), reload);

  return (
    <div className="flex flex-col gap-8">
      {props.held && (
        <section aria-labelledby="pay-title" className="flex flex-col gap-4">
          <h2
            id="pay-title"
            className="site-display text-2xl/tight text-(--site-ink)"
          >
            {t('pay_title')}
          </h2>
          {props.payment?.qrPayload && (
            <figure className="flex max-w-72 flex-col gap-2">
              <QrCode
                value={props.payment.qrPayload}
                label={t('qr_label', { amount: props.due })}
                className="
                  aspect-square w-full border border-(--site-line) bg-white
                "
              />
              <figcaption className="text-sm/5 text-(--site-muted)">{t('qr_hint')}</figcaption>
            </figure>
          )}
          <div className="flex flex-wrap gap-3">
            {props.payment?.paymentUrl && <a href={props.payment.paymentUrl} className={solid}>{t('pay_continue', { provider: t(`pay_${props.payment.provider}`) })}</a>}
            <button type="button" className={props.payment?.paymentUrl ? line : solid} disabled={pending} onClick={check}>{t('check_payment')}</button>
          </div>
          {props.payWith.length > 0 && (
            <div className="flex flex-col gap-2">
              <p className="text-sm/5 text-(--site-muted)">{t('pay_other')}</p>
              <div className="flex flex-wrap gap-3">
                {props.payWith.map(provider => (
                  <button key={provider} type="button" className={line} disabled={pending} onClick={() => pay(provider)}>
                    {t('pay_with', { provider: t(`pay_${provider}`) })}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {props.cancel && (
        <section
          aria-labelledby="cancel-title"
          className="flex flex-col gap-3 border-t border-(--site-line) pt-6"
        >
          <h2
            id="cancel-title"
            className="text-base/6 font-medium text-(--site-ink)"
          >
            {t('cancel_title')}
          </h2>
          <p className="text-base/7 text-(--site-muted)">
            {props.held ? t('cancel_held') : props.cancel.fee ? t('cancel_fee', { fee: props.cancel.fee }) : t('cancel_free')}
          </p>
          {confirming
            ? (
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    className={cn(solid, `
                      bg-(--site-error)
                      hover:bg-(--site-ink)
                    `)}
                    disabled={pending}
                    onClick={cancel}
                  >
                    {pending ? t('cancelling') : t('cancel_confirm')}
                  </button>
                  <button type="button" className={line} disabled={pending} onClick={() => setConfirming(false)}>{t('cancel_keep')}</button>
                </div>
              )
            : <button type="button" className={cn(line, 'self-start')} onClick={() => setConfirming(true)}>{t('cancel_start')}</button>}
        </section>
      )}
      <p aria-live="polite" className="text-sm/5 text-(--site-error)">{message}</p>
    </div>
  );
}
