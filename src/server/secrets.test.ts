import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadKeyring } from '@/libs/KeyringEnv';
import { decryptSecret, encryptSecret } from './secrets';

const k1 = randomBytes(32).toString('base64');
const k2 = randomBytes(32).toString('base64');

describe('per-property secrets (AES-256-GCM)', () => {
  it('round-trips, with a fresh IV each time', () => {
    const keyring = loadKeyring({ ENCRYPTION_KEY: k1 })!;
    const a = encryptSecret(keyring, 'p1/khalti.secret_key', 'live_secret_key_abc');
    const b = encryptSecret(keyring, 'p1/khalti.secret_key', 'live_secret_key_abc');

    expect(a.keyVersion).toBe(1);
    expect(a.ciphertext).not.toBe(b.ciphertext);
    expect(a.ciphertext).not.toContain('live_secret');
    expect(decryptSecret(keyring, 'p1/khalti.secret_key', a)).toBe('live_secret_key_abc');
  });

  it('refuses a value moved to another property or altered', () => {
    const keyring = loadKeyring({ ENCRYPTION_KEY: k1 })!;
    const stored = encryptSecret(keyring, 'p1/khalti.secret_key', 'secret');

    expect(() => decryptSecret(keyring, 'p2/khalti.secret_key', stored)).toThrow();

    const bytes = Buffer.from(stored.ciphertext, 'base64');
    bytes[14]! ^= 1;

    expect(() => decryptSecret(keyring, 'p1/khalti.secret_key', { ...stored, ciphertext: bytes.toString('base64') })).toThrow();
  });

  it('reads the previous key while rotating, and writes with the new one', () => {
    const old = encryptSecret(loadKeyring({ ENCRYPTION_KEY: k1 })!, 'c', 'secret');
    const rotated = loadKeyring({ ENCRYPTION_KEY: k2, ENCRYPTION_KEY_VERSION: '2', ENCRYPTION_KEY_PREVIOUS: k1 })!;

    expect(decryptSecret(rotated, 'c', old)).toBe('secret');
    expect(encryptSecret(rotated, 'c', 'secret').keyVersion).toBe(2);
    expect(() => decryptSecret(loadKeyring({ ENCRYPTION_KEY: k2, ENCRYPTION_KEY_VERSION: '2' })!, 'c', old)).toThrow(/version 1/);
  });

  it('has no keyring without ENCRYPTION_KEY, and rejects a short key', () => {
    expect(loadKeyring({})).toBeNull();
    expect(() => loadKeyring({ ENCRYPTION_KEY: 'c2hvcnQ=' })).toThrow();
  });
});
