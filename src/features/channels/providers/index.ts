import type { ChannelProvider } from './types';
import { channex } from './channex';
import { fake } from './fake';

/** Channel-manager adapters by name (ADR-030). */
const PROVIDERS: Record<ChannelProvider['name'], ChannelProvider> = { channex, fake };

export function channelProviderFor(name: ChannelProvider['name']): ChannelProvider {
  return PROVIDERS[name];
}
