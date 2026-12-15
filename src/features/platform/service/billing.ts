import type { UpgradePath } from '../billingModel';
import { AppConfig } from '@/utils/AppConfig';

// The BillingProvider seam (ADR-016). In the MVP every subscription is `manual`: StayFlo invoices the group,
// it pays off-platform (bank transfer, Fonepay) and a superadmin changes the plan and status (Unit 7.3).
// A `stripe` provider would return a checkout instead, without the billing page changing.

export type BillingProvider = {
  name: 'manual' | 'stripe';
  /** Where the billing page sends a group that wants to pay or change plan. */
  upgradePath: () => UpgradePath;
};

const manualBilling: BillingProvider = {
  name: 'manual',
  upgradePath: () => ({ kind: 'contact', email: AppConfig.email.support, methods: ['bank_transfer', 'fonepay'] }),
};

export function billingProvider(name: BillingProvider['name']): BillingProvider {
  if (name !== 'manual') {
    throw new Error(`Billing provider "${name}" isn't available yet (ADR-016).`);
  }
  return manualBilling;
}
