import type { GatewayName, PaymentProvider } from './types';
import { fakePaymentsEnabled } from '@/libs/FakePaymentsEnv';
import { fake } from './fake';
import { fonepay } from './fonepay';
import { khalti } from './khalti';
import { razorpay } from './razorpay';
import { stripe } from './stripe';

/** Gateway adapters by name (ADR-012, ADR-040). `fake` only with PAYMENTS_FAKE=1 (development and e2e, Unit 10.3). */
const PROVIDERS: Partial<Record<PaymentProvider['name'], PaymentProvider>> = { khalti, fonepay, stripe, razorpay };

/** Every real gateway, in the order the settings page and the folio list them. */
const GATEWAYS: readonly GatewayName[] = ['khalti', 'fonepay', 'razorpay', 'stripe'];

/** The adapter for a provider, or an error when it isn't built yet (or is the fake one, switched off). */
export function providerFor(name: PaymentProvider['name']): PaymentProvider {
  const provider = name === 'fake' ? (fakePaymentsEnabled() ? fake : undefined) : PROVIDERS[name];
  if (!provider) {
    throw new Error(`No ${name} adapter`);
  }
  return provider;
}

/** The gateways that take this currency (Units 8.1, 12.4): Khalti and Fonepay NPR, Razorpay INR, Stripe most others. */
export function gatewaysFor(currency: string): GatewayName[] {
  return GATEWAYS.filter(name => providerFor(name).currencies.includes(currency));
}
