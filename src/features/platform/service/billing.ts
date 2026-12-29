import type { UpgradePath } from '../billingModel';
import { AppConfig } from '@/utils/AppConfig';

// The BillingProvider seam (ADR-016). `manual`: StayFlo invoices the group, it pays off-platform (bank
// transfer, Fonepay) and a superadmin changes the plan and status (Unit 7.3). Groups outside Nepal subscribe
// through StayFlo's Stripe instead (Unit 12.4, ADR-040, stripeBilling.ts), and the billing page offers that.

export type BillingProvider = {
  name: 'manual';
  /** Where the billing page sends a group that wants to pay or change plan. */
  upgradePath: () => UpgradePath;
};

const manualBilling: BillingProvider = {
  name: 'manual',
  upgradePath: () => ({ kind: 'contact', email: AppConfig.email.support, methods: ['bank_transfer', 'fonepay'] }),
};

export function billingProvider(_name: 'manual'): BillingProvider {
  return manualBilling;
}
