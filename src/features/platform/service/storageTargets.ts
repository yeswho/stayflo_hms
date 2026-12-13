import type { ProbeResult, SaveStorageTargetData, StorageTargetView } from '../storageModel';
import type { AuditEntry } from '@/server/audit';
import type { StorageTarget } from '@/server/storage';
import type { DbExecutor } from '@/server/tx';
import { asc, eq, sql } from 'drizzle-orm';
import { loadKeyring } from '@/libs/KeyringEnv';
import { storageTarget } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { encryptSecret } from '@/server/secrets';
import { loadStorageTargets, storageSecretContext } from '@/server/storageTargets';
import 'server-only';

// Storage settings writes (/admin/settings/storage, ADR-027), in the platform action's system transaction.
// Rules: the id never changes; a target holding files can't move to another bucket or be deleted; only a
// target whose last connection test passed can become active.

type Audit = (entry: AuditEntry) => Promise<void>;

const rowsOf = <T>(result: unknown) => (result as { rows: T[] }).rows;

/**
 * Stored files per target, across every tenant: ID scans, invoice PDFs, import files and report exports.
 * A bare key counts for `env`. A full scan of four tables; fine at MVP scale and only on this admin page.
 */
export async function filesByTarget(tx: DbExecutor): Promise<Map<string, number>> {
  const rows = rowsOf<{ target: string; files: number }>(await tx.execute(sql`
    with refs as (
      select unnest(id_scan_keys) as ref from registration
      union all select unnest(id_scan_keys) from guest
      union all select pdf_key from invoice where pdf_key is not null
      union all select file_key from import_batch
      union all select file_key from report_export where file_key is not null
    )
    select case when split_part(ref, ':', 1) ~ '^[a-z0-9][a-z0-9-]{1,30}$' and position(':' in ref) > 0
                then split_part(ref, ':', 1) else 'env' end as target,
           count(*)::int as files
    from refs group by 1
  `));
  return new Map(rows.map(row => [row.target, Number(row.files)]));
}

export async function listTargets(tx: DbExecutor): Promise<StorageTargetView[]> {
  const [rows, loaded, files] = [
    await tx.select().from(storageTarget).orderBy(asc(storageTarget.createdAt)),
    await loadStorageTargets(tx),
    await filesByTarget(tx),
  ];
  const readable = new Set(loaded.filter(target => target.secretAccessKey !== null).map(target => target.id));
  return rows.map(row => ({
    id: row.id,
    label: row.label,
    provider: row.provider,
    endpoint: row.endpoint,
    region: row.region,
    bucket: row.bucket,
    accessKeyId: row.accessKeyId,
    active: row.isActive,
    secretReadable: readable.has(row.id),
    lastTest: row.lastTestedAt ? { at: row.lastTestedAt.toISOString(), ok: row.lastTestOk === true, error: row.lastTestError } : null,
    files: files.get(row.id) ?? 0,
    updatedAt: row.updatedAt.toISOString(),
  }));
}

/** The target with its secret decrypted; NOT_FOUND, or CONFLICT when the secret can't be read. */
async function usableTarget(tx: DbExecutor, id: string): Promise<StorageTarget> {
  const target = (await loadStorageTargets(tx)).find(candidate => candidate.id === id);
  if (!target) {
    throw new DomainError('NOT_FOUND', 'There is no such storage target.');
  }
  if (target.secretAccessKey === null) {
    throw new DomainError('CONFLICT', 'This target\'s secret can\'t be decrypted with the current ENCRYPTION_KEY. Enter the secret again.', { fieldErrors: { secretAccessKey: ['unreadable'] } });
  }
  return target;
}

/** Creates or edits a target. A new or changed location or key must be tested again before it is used. */
export async function saveTarget(userId: string, tx: DbExecutor, input: SaveStorageTargetData, audit: Audit) {
  const keyring = loadKeyring();
  if (!keyring) {
    throw new DomainError('CONFLICT', 'Set ENCRYPTION_KEY before saving storage credentials.', { fieldErrors: { secretAccessKey: ['keyring'] } });
  }
  const sealed = input.secretAccessKey ? encryptSecret(keyring, storageSecretContext(input.id), input.secretAccessKey) : null;
  const location = { provider: input.provider, endpoint: input.endpoint, region: input.region, bucket: input.bucket };
  const untested = { lastTestedAt: null, lastTestOk: null, lastTestError: null };

  if (input.create) {
    const inserted = await tx
      .insert(storageTarget)
      .values({ id: input.id, label: input.label, ...location, accessKeyId: input.accessKeyId, secretCiphertext: sealed!.ciphertext, keyVersion: sealed!.keyVersion, forcePathStyle: input.forcePathStyle, createdBy: userId })
      .onConflictDoNothing()
      .returning({ id: storageTarget.id });
    if (inserted.length === 0) {
      throw new DomainError('CONFLICT', 'A storage target with this id already exists.', { fieldErrors: { id: ['taken'] } });
    }
    await audit({ action: 'storage.target_create', entityType: 'storage_target', entityId: input.id, after: { label: input.label, ...location, accessKeyId: input.accessKeyId } });
    return { id: input.id };
  }

  const [before] = await tx.select().from(storageTarget).where(eq(storageTarget.id, input.id)).for('update');
  if (!before) {
    throw new DomainError('NOT_FOUND', 'There is no such storage target.');
  }
  const moved = before.provider !== input.provider || before.endpoint !== input.endpoint || before.region !== input.region || before.bucket !== input.bucket;
  if (moved && ((await filesByTarget(tx)).get(input.id) ?? 0) > 0) {
    // Its stored references would point into a bucket that doesn't hold them
    throw new DomainError('CONFLICT', 'This target holds files, so its bucket can\'t change. Add a new target instead.', { fieldErrors: { bucket: ['in_use'] } });
  }
  const credentialsChanged = sealed !== null || before.accessKeyId !== input.accessKeyId;
  await tx
    .update(storageTarget)
    .set({
      label: input.label,
      ...location,
      accessKeyId: input.accessKeyId,
      forcePathStyle: input.forcePathStyle,
      ...(sealed && { secretCiphertext: sealed.ciphertext, keyVersion: sealed.keyVersion }),
      ...((moved || credentialsChanged) && untested),
      updatedAt: new Date(),
    })
    .where(eq(storageTarget.id, input.id));
  await audit({
    action: 'storage.target_update',
    entityType: 'storage_target',
    entityId: input.id,
    before: { label: before.label, provider: before.provider, endpoint: before.endpoint, region: before.region, bucket: before.bucket, accessKeyId: before.accessKeyId },
    after: { label: input.label, ...location, accessKeyId: input.accessKeyId, secretChanged: sealed !== null },
  });
  return { id: input.id };
}

/** Runs the connection test and records its outcome on the target. */
export async function testTarget(tx: DbExecutor, id: string, probe: (target: StorageTarget) => Promise<ProbeResult>, audit: Audit): Promise<ProbeResult> {
  const result = await probe(await usableTarget(tx, id));
  const failed = result.steps.find(step => !step.ok);
  await tx
    .update(storageTarget)
    .set({ lastTestedAt: new Date(), lastTestOk: result.ok, lastTestError: failed ? `${failed.step}: ${failed.error}` : null })
    .where(eq(storageTarget.id, id));
  await audit({ action: 'storage.target_test', entityType: 'storage_target', entityId: id, after: result });
  return result;
}

/** Sends new files to `id`, or (`env`) back to the S3_* bucket. Only a target whose last test passed. */
export async function activateTarget(tx: DbExecutor, id: string, audit: Audit) {
  const [current] = await tx.select({ id: storageTarget.id }).from(storageTarget).where(eq(storageTarget.isActive, true)).for('update');
  if (id !== 'env') {
    const [row] = await tx.select({ lastTestOk: storageTarget.lastTestOk }).from(storageTarget).where(eq(storageTarget.id, id)).for('update');
    if (!row) {
      throw new DomainError('NOT_FOUND', 'There is no such storage target.');
    }
    await usableTarget(tx, id);
    if (row.lastTestOk !== true) {
      throw new DomainError('CONFLICT', 'Test the connection first: only a target whose last test passed can be used.', { fieldErrors: { id: ['untested'] } });
    }
  }
  await tx.update(storageTarget).set({ isActive: false, updatedAt: new Date() }).where(eq(storageTarget.isActive, true));
  if (id !== 'env') {
    await tx.update(storageTarget).set({ isActive: true, updatedAt: new Date() }).where(eq(storageTarget.id, id));
  }
  await audit({ action: 'storage.target_activate', entityType: 'storage_target', entityId: id, before: { active: current?.id ?? 'env' }, after: { active: id } });
  return { active: id };
}

/** Writes the bucket's CORS rule for the given origins (browser uploads need it). */
export async function applyCors(tx: DbExecutor, id: string, origins: string[], cors: (target: StorageTarget, origins: string[]) => Promise<void>, audit: Audit) {
  const target = await usableTarget(tx, id);
  try {
    await cors(target, origins);
  } catch (error) {
    throw new DomainError('CONFLICT', `The provider refused the CORS rule: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300), { fieldErrors: { origins: ['refused'] } });
  }
  await audit({ action: 'storage.target_cors', entityType: 'storage_target', entityId: id, after: { origins } });
  return { id, origins };
}

/** Removes a target that is not active and holds no files. */
export async function deleteTarget(tx: DbExecutor, id: string, audit: Audit) {
  const [row] = await tx.select({ isActive: storageTarget.isActive, label: storageTarget.label, bucket: storageTarget.bucket }).from(storageTarget).where(eq(storageTarget.id, id)).for('update');
  if (!row) {
    throw new DomainError('NOT_FOUND', 'There is no such storage target.');
  }
  if (row.isActive) {
    throw new DomainError('CONFLICT', 'The active target can\'t be deleted. Make another one active first.', { fieldErrors: { id: ['active'] } });
  }
  const files = (await filesByTarget(tx)).get(id) ?? 0;
  if (files > 0) {
    throw new DomainError('CONFLICT', `${files} stored files use this target, so it can't be deleted.`, { fieldErrors: { id: ['in_use', String(files)] } });
  }
  await tx.delete(storageTarget).where(eq(storageTarget.id, id));
  await audit({ action: 'storage.target_delete', entityType: 'storage_target', entityId: id, before: row });
  return { id };
}
