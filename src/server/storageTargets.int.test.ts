import type { TestDb } from '@tests/support/db';
import { Buffer } from 'node:buffer';
import { createTestDb } from '@tests/support/db';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadKeyring } from '@/libs/KeyringEnv';
import { storageTarget } from '@/models/Schema';
import { encryptSecret } from './secrets';
import { setStorageTargetSource, storageConfigured } from './storage';
import { loadStorageTargets, storageSecretContext } from './storageTargets';
import { anonymousTransaction, systemTransaction, tenantTransaction } from './tx';

const KEY = Buffer.alloc(32, 7).toString('base64');

describe('storage targets in the database (ADR-027)', () => {
  let t: TestDb;

  const insert = async (id: string, secret: string, extra: { isActive?: boolean; secretFor?: string } = {}) => {
    const sealed = encryptSecret(loadKeyring()!, storageSecretContext(extra.secretFor ?? id), secret);
    await systemTransaction(t.db, tx => tx.insert(storageTarget).values({
      id,
      label: id,
      provider: 'backblaze',
      endpoint: 'https://s3.us-west-004.backblazeb2.com',
      region: 'us-west-004',
      bucket: `${id}-bucket`,
      accessKeyId: `${id}-key`,
      secretCiphertext: sealed.ciphertext,
      keyVersion: sealed.keyVersion,
      isActive: extra.isActive ?? false,
      createdBy: 'user_admin',
    }));
  };

  beforeAll(async () => {
    vi.stubEnv('ENCRYPTION_KEY', KEY);
    t = await createTestDb();
  });

  beforeEach(async () => {
    await t.resetDb();
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await t.close();
  });

  // PGlite runs one transaction at a time (in process, and through pglite-server in dev): a first load of the
  // targets on another connection, awaited inside a transaction, would wait for that transaction forever
  it('loads the targets inside an open transaction on that transaction, not on another connection', async () => {
    await insert('b2-main', 'app-key-1', { isActive: true });
    const elsewhere = vi.fn(() => anonymousTransaction(t.db, tx => loadStorageTargets(tx)));
    setStorageTargetSource(elsewhere);
    try {
      const inside = tenantTransaction(t.db, { orgId: 'org_any' }, () => storageConfigured());
      const deadlocked = new Promise(resolve => setTimeout(resolve, 3000, 'deadlocked'));

      expect(await Promise.race([inside, deadlocked])).toBe(true);
      expect(elsewhere).not.toHaveBeenCalled();
    } finally {
      setStorageTargetSource(null);
    }
  });

  it('gives the app role the targets with their secrets decrypted, through the definer function only', async () => {
    await insert('b2-main', 'app-key-1', { isActive: true });
    await insert('b2-old', 'app-key-0');

    const targets = await anonymousTransaction(t.db, tx => loadStorageTargets(tx));

    expect(targets.sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: 'b2-main', provider: 'backblaze', endpoint: 'https://s3.us-west-004.backblazeb2.com', region: 'us-west-004', bucket: 'b2-main-bucket', accessKeyId: 'b2-main-key', secretAccessKey: 'app-key-1', forcePathStyle: true, active: true },
      expect.objectContaining({ id: 'b2-old', secretAccessKey: 'app-key-0', active: false }),
    ]);
    // A tenant transaction reads them the same way, but never the table itself
    expect(await tenantTransaction(t.db, { orgId: 'org_any' }, tx => loadStorageTargets(tx))).toHaveLength(2);
    await expect(anonymousTransaction(t.db, tx => tx.select().from(storageTarget))).rejects.toMatchObject({ cause: { message: expect.stringMatching(/permission denied/) } });
    await expect(anonymousTransaction(t.db, tx => tx.execute(sql`update storage_target set bucket = 'x'`))).rejects.toMatchObject({ cause: { message: expect.stringMatching(/permission denied/) } });
  });

  it('allows one active target, rejects reserved or malformed ids, and leaves a moved secret unreadable', async () => {
    await insert('b2-main', 's', { isActive: true });

    await expect(insert('b2-second', 's', { isActive: true })).rejects.toThrow();
    await expect(insert('env', 's')).rejects.toThrow();
    await expect(insert('Bad_Id', 's')).rejects.toThrow();

    // Ciphertext sealed for another target fails its AAD check: the secret is null, never wrong
    await insert('b2-copy', 's', { secretFor: 'b2-main' });
    const copied = (await anonymousTransaction(t.db, tx => loadStorageTargets(tx))).find(target => target.id === 'b2-copy');

    expect(copied?.secretAccessKey).toBeNull();
  });
});
