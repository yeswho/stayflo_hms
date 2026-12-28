import type { PaymentProvider } from './types';
import { fonepay } from './fonepay';
import { khalti } from './khalti';

/** Gateway adapters by name (ADR-012). */
const PROVIDERS: Partial<Record<PaymentProvider['name'], PaymentProvider>> = { khalti, fonepay };

/** The adapter for a provider, or an error when it isn't built yet. */
export function providerFor(name: PaymentProvider['name']): PaymentProvider {
  const provider = PROVIDERS[name];
  if (!provider) {
    throw new Error(`No ${name} adapter`);
  }
  return provider;
}

/** The built gateways that take this currency (Unit 8.1): Khalti and Fonepay take only NPR. */
export function gatewaysFor(currency: string): Array<'khalti' | 'fonepay'> {
  return (['khalti', 'fonepay'] as const).filter(name => providerFor(name).currencies.includes(currency));
}
