import * as z from 'zod';

// Inputs of the channel actions (Unit 9.1).

const blankToNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value);

/**
 * Connect the property to a channel manager, or change an existing connection: the partner's property ID,
 * sandbox or live, and the API key. The key is write-only; blank keeps the stored one. The fake channel
 * takes no key and only runs in test mode.
 */
export const ConnectChannelInput = z.object({
  provider: z.enum(['channex', 'fake']),
  testMode: z.boolean(),
  partnerPropertyId: z.string().trim().min(1).max(100).regex(/^[\w-]+$/),
  apiKey: z.preprocess(blankToNull, z.string().trim().min(16).max(200).regex(/^\S+$/).nullable().default(null)),
});
export type ConnectChannelData = z.output<typeof ConnectChannelInput>;

/** Check a connection again now, or disconnect it. */
export const ChannelConnectionInput = z.object({ connectionId: z.uuid() });
