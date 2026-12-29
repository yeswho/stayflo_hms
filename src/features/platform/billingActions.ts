'use server';

import { getLocale } from 'next-intl/server';
import { stripeBilling } from '@/libs/BillingEnv';
import { action } from '@/server/action';
import { publicOrigin } from '@/server/origin';
import { BillingCheckoutInput, BillingPortalInput } from './billingModel';
import { openPortal, startCheckout } from './service/stripeBilling';

// The billing page's two writes for groups outside Nepal (Unit 12.4, FR-24.4, ADR-040). Both only open a
// Stripe page: the subscription itself changes through the webhook, from Stripe's own record.

/** Subscribe: a Stripe Checkout page for the chosen plan, in the group's currency. */
export const startBillingCheckout = action(
  { name: 'billing.checkout', scope: 'org', permission: 'org.billing.manage', input: BillingCheckoutInput },
  async ({ ctx, tx, input, audit }) => startCheckout(ctx, tx, input, audit, { config: stripeBilling(), origin: await publicOrigin(), locale: await getLocale() }),
);

/** Manage billing: Stripe's customer portal (card, invoices, cancel). */
export const openBillingPortal = action(
  { name: 'billing.portal', scope: 'org', permission: 'org.billing.manage', input: BillingPortalInput },
  async ({ ctx, tx, audit }) => openPortal(ctx, tx, audit, { config: stripeBilling(), origin: await publicOrigin(), locale: await getLocale() }),
);
