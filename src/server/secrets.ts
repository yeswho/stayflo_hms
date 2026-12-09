import type { Keyring } from '@/libs/KeyringEnv';
import { Buffer } from 'node:buffer';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import 'server-only';

// AES-256-GCM for per-property secrets (ARCHITECTURE §11). The ciphertext is bound to where it is stored
// (`context`, e.g. `<propertyId>/khalti.secret_key`) as additional authenticated data, so a value copied to
// another property or name fails to decrypt instead of being used.

const IV_BYTES = 12;
const TAG_BYTES = 16;

export function encryptSecret(keyring: Keyring, context: string, plaintext: string): { ciphertext: string; keyVersion: number } {
  const key = Buffer.from(keyring.keys.get(keyring.version)!, 'base64');
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return { ciphertext: Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64'), keyVersion: keyring.version };
}

/** Throws when the key version is unknown or the value was altered or moved. */
export function decryptSecret(keyring: Keyring, context: string, stored: { ciphertext: string; keyVersion: number }): string {
  const encoded = keyring.keys.get(stored.keyVersion);
  if (!encoded) {
    throw new Error(`No encryption key for version ${stored.keyVersion}`);
  }
  const key = Buffer.from(encoded, 'base64');
  const data = Buffer.from(stored.ciphertext, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, IV_BYTES));
  decipher.setAAD(Buffer.from(context, 'utf8'));
  decipher.setAuthTag(data.subarray(data.length - TAG_BYTES));
  return Buffer.concat([decipher.update(data.subarray(IV_BYTES, data.length - TAG_BYTES)), decipher.final()]).toString('utf8');
}
