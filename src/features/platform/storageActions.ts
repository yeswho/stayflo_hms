'use server';

import type { ActionResult } from '@/server/action';
import * as z from 'zod';
import { publicOrigin } from '@/server/origin';
import { platformAction } from '@/server/platform';
import { invalidateStorageTargets } from '@/server/storage';
import { probeTarget, putBucketCors } from './service/storageProbe';
import { activateTarget, applyCors, deleteTarget, saveTarget, testTarget } from './service/storageTargets';
import { SaveStorageTargetInput, TARGET_ID } from './storageModel';

// Storage settings writes (/admin/settings/storage, ADR-027): superadmin only. Each one that changes which
// bucket new files go to refreshes this server's storage snapshot once it has committed; other servers and
// the worker pick it up within 30 seconds.

const TargetId = z.object({ id: z.string().regex(TARGET_ID) });

/** Runs a platform action, then (if it succeeded) reloads the storage targets after its commit. */
function refreshing<T>(run: (call: { input: unknown }) => Promise<ActionResult<T>>) {
  return async (call: { input: unknown }): Promise<ActionResult<T>> => {
    const result = await run(call);
    if (result.ok) {
      await invalidateStorageTargets();
    }
    return result;
  };
}

const save = platformAction({ name: 'storage.target_save', permission: 'platform.settings.manage', input: SaveStorageTargetInput }, ({ ctx, tx, input, audit }) => saveTarget(ctx.userId, tx, input, audit));
export async function saveStorageTarget(call: { input: unknown }) {
  return refreshing(save)(call);
}

const test = platformAction({ name: 'storage.target_test', permission: 'platform.settings.manage', input: TargetId }, async ({ tx, input, audit }) => {
  const origin = await publicOrigin();
  return testTarget(tx, input.id, target => probeTarget(target, origin), audit);
});
export async function testStorageTarget(call: { input: unknown }) {
  return test(call);
}

const activate = platformAction({
  name: 'storage.target_activate',
  permission: 'platform.settings.manage',
  input: z.object({ id: z.union([z.literal('env'), z.string().regex(TARGET_ID)]) }),
}, ({ tx, input, audit }) => activateTarget(tx, input.id, audit));
export async function activateStorageTarget(call: { input: unknown }) {
  return refreshing(activate)(call);
}

const cors = platformAction({
  name: 'storage.target_cors',
  permission: 'platform.settings.manage',
  input: TargetId.extend({ origins: z.array(z.url({ protocol: /^https?$/ }).transform(url => url.replace(/\/$/, ''))).min(1).max(5) }),
}, ({ tx, input, audit }) => applyCors(tx, input.id, input.origins, putBucketCors, audit));
export async function applyStorageCors(call: { input: unknown }) {
  return cors(call);
}

const remove = platformAction({ name: 'storage.target_delete', permission: 'platform.settings.manage', input: TargetId }, ({ tx, input, audit }) => deleteTarget(tx, input.id, audit));
export async function deleteStorageTarget(call: { input: unknown }) {
  return refreshing(remove)(call);
}
