import type { StorageProvider, StorageTarget } from './storage';
import type { DbExecutor } from './tx';
import { sql } from 'drizzle-orm';
import { loadKeyring } from '@/libs/KeyringEnv';
import { decryptSecret } from './secrets';
import 'server-only';

// Reads the superadmin's storage targets (ADR-027) through stayflo_storage_targets(), the one door to
// storage_target for stayflo_app, and decrypts each secret with the environment's keyring. Shared by the
// app (src/server/db.ts) and the worker, which register it as storage.ts's target source.

type Row = {
  id: string;
  provider: StorageProvider;
  endpoint: string | null;
  region: string;
  bucket: string;
  access_key_id: string;
  secret_ciphertext: string;
  key_version: number;
  force_path_style: boolean;
  is_active: boolean;
};

/** The AAD a target's secret is bound to, so a ciphertext copied to another target fails to decrypt. */
export const storageSecretContext = (id: string) => `platform/storage/${id}`;

export async function loadStorageTargets(tx: DbExecutor): Promise<StorageTarget[]> {
  const result = await tx.execute(sql`select * from stayflo_storage_targets()`);
  // node-postgres and PGlite both return `{ rows }`
  const rows = (result as unknown as { rows: Row[] }).rows;
  const keyring = loadKeyring();
  return rows.map((row) => {
    let secretAccessKey: string | null = null;
    if (keyring) {
      try {
        secretAccessKey = decryptSecret(keyring, storageSecretContext(row.id), { ciphertext: row.secret_ciphertext, keyVersion: row.key_version });
      } catch {
        // left null: using this target throws a clear error instead of signing with a wrong key
      }
    }
    return {
      id: row.id,
      provider: row.provider,
      endpoint: row.endpoint,
      region: row.region,
      bucket: row.bucket,
      accessKeyId: row.access_key_id,
      secretAccessKey,
      forcePathStyle: row.force_path_style,
      active: row.is_active,
    };
  });
}
