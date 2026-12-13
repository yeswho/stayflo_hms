import type { DbExecutor } from './tx';
import { AsyncLocalStorage } from 'node:async_hooks';

// The transaction the current async call chain runs in, set by the helpers in ./tx. Code that needs one more
// read while a caller holds a transaction (the storage targets) reads on it instead of a second connection:
// PGlite runs one transaction at a time, in tests and behind pglite-server in dev, so waiting on another
// connection there never returns.
export const openTransaction = new AsyncLocalStorage<DbExecutor>();

/** The transaction this call runs inside, if any. */
export function currentTransaction(): DbExecutor | undefined {
  return openTransaction.getStore();
}
