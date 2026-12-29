'use client';

import type { PlanView } from '../billingModel';
import type { ActionCall, ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/utils/Helpers';
import { formatMoney } from '@/utils/money';

// The billing page's Stripe part (Unit 12.4, ADR-040): pick a plan and go to Stripe Checkout, or, once
// subscribed, go to Stripe's portal. Each opens a Stripe page; the plan changes here when Stripe confirms.

export type BillingAction = (call: ActionCall<'org'>) => Promise<ActionResult<unknown>>;

function useStripePage() {
  const t = useTranslations('BillingPage');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async (run: BillingAction, input: object) => {
    setPending(true);
    setError(null);
    const result = await run({ input, idempotencyKey: crypto.randomUUID() });
    if (result.ok) {
      // Stays pending while the browser leaves for Stripe
      window.location.assign((result.data as { url: string }).url);
      return;
    }
    const reason = Object.values(result.error.fieldErrors ?? {})[0]?.[0];
    setError(reason === 'subscribed' ? t('stripe_error_subscribed') : reason === 'unavailable' ? t('stripe_error_unavailable') : t('stripe_error'));
    setPending(false);
  };
  return { pending, error, go };
}

export function StripeSubscribe(props: { plans: PlanView[]; current: string | null; checkout: BillingAction }) {
  const t = useTranslations('BillingPage');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const page = useStripePage();
  const [chosen, setChosen] = useState(() => props.plans.find(p => p.code === props.current)?.code ?? props.plans[0]?.code ?? '');
  return (
    <form
      className="mt-3 space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        void page.go(props.checkout, { planCode: chosen });
      }}
    >
      <fieldset>
        <legend className="sr-only">{t('stripe_choose')}</legend>
        <div className="divide-y rounded-lg border bg-card">
          {props.plans.map(p => (
            <label
              key={p.code}
              className={cn(
                `
                  flex min-h-11 cursor-pointer items-center gap-3 px-4 py-2.5
                  text-sm
                  has-focus-visible:outline-2
                  has-focus-visible:-outline-offset-2
                  has-focus-visible:outline-ring
                `,
                chosen === p.code && 'bg-muted/60',
              )}
            >
              <input
                type="radio"
                name="plan"
                value={p.code}
                checked={chosen === p.code}
                onChange={() => setChosen(p.code)}
                className="size-4 accent-primary"
              />
              <span className="flex-1 font-medium">{p.name}</span>
              <span className="num">{t('stripe_price', { price: formatMoney(BigInt(p.priceMinor), p.currency, locale) })}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <Button type="submit" size="sm" pending={page.pending} disabled={!chosen}>
        {page.pending ? t('stripe_opening') : t('stripe_subscribe')}
      </Button>
      <p
        role="alert"
        className={page.error
          ? 'text-sm text-signal-danger'
          : `sr-only`}
      >
        {page.error}
      </p>
    </form>
  );
}

export function StripeManage(props: { portal: BillingAction }) {
  const t = useTranslations('BillingPage');
  const page = useStripePage();
  return (
    <div className="mt-3 space-y-2">
      <Button type="button" variant="outline" size="sm" pending={page.pending} onClick={() => void page.go(props.portal, {})}>
        {page.pending ? t('stripe_opening') : t('stripe_manage')}
      </Button>
      <p
        role="alert"
        className={page.error
          ? 'text-sm text-signal-danger'
          : `sr-only`}
      >
        {page.error}
      </p>
    </div>
  );
}
