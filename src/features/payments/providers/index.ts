import type { PaymentProvider } from './types';
import { khalti } from './khalti';

/** Gateway adapters by name (ADR-012). Fonepay joins in Unit 4.6. */
const PROVIDERS: Partial<Record<PaymentProvider['name'], PaymentProvider>> = { khalti };

/** The adapter for a provider, or an error when it isn't built yet. */
export function providerFor(name: PaymentProvider['name']): PaymentProvider {
  const provider = PROVIDERS[name];
  if (!provider) {
    throw new Error(`No ${name} adapter`);
  }
  return provider;
}
