import * as z from 'zod';

// Encryption keys for per-property secrets (ARCHITECTURE §11, Unit 4.5). Read by the app and the worker
// alike, so neither Env.ts (needs the app's Clerk keys) nor WorkerEnv.ts (needs Redis) owns them; both
// also declare them so a malformed key fails at startup.
//   ENCRYPTION_KEY           base64 of 32 random bytes (`openssl rand -base64 32`), in .env.local
//   ENCRYPTION_KEY_VERSION   the version new secrets are written with (default 1)
//   ENCRYPTION_KEY_PREVIOUS  while rotating: the key of version − 1, still accepted for reading

// atob, not Buffer: Env.ts (which spreads this schema) is also bundled for the browser
const decodedLength = (value: string) => {
  try {
    return atob(value).length;
  } catch {
    return 0;
  }
};
const key = z.string().trim().refine(value => decodedLength(value) === 32, 'Must be base64 of 32 bytes');

export const keyringSchema = {
  ENCRYPTION_KEY: key.optional(),
  ENCRYPTION_KEY_VERSION: z.coerce.number().int().min(1).max(32_000).default(1),
  ENCRYPTION_KEY_PREVIOUS: key.optional(),
};

/** Key version → base64 key. */
export type Keyring = { version: number; keys: ReadonlyMap<number, string> };

/** The keys from the environment, or null when no ENCRYPTION_KEY is set (secrets can't be saved or read). */
export function loadKeyring(source: Record<string, string | undefined> = process.env): Keyring | null {
  const env = z.object(keyringSchema).parse({
    ENCRYPTION_KEY: source.ENCRYPTION_KEY || undefined,
    ENCRYPTION_KEY_VERSION: source.ENCRYPTION_KEY_VERSION || undefined,
    ENCRYPTION_KEY_PREVIOUS: source.ENCRYPTION_KEY_PREVIOUS || undefined,
  });
  if (!env.ENCRYPTION_KEY) {
    return null;
  }
  const keys = new Map<number, string>([[env.ENCRYPTION_KEY_VERSION, env.ENCRYPTION_KEY]]);
  if (env.ENCRYPTION_KEY_PREVIOUS && env.ENCRYPTION_KEY_VERSION > 1) {
    keys.set(env.ENCRYPTION_KEY_VERSION - 1, env.ENCRYPTION_KEY_PREVIOUS);
  }
  return { version: env.ENCRYPTION_KEY_VERSION, keys };
}
