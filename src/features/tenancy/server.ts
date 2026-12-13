// The tenancy feature's app-only API (ARCHITECTURE §4). index.ts is imported by the worker, which must
// never load Clerk's Next.js SDK, so the Clerk re-sync used by /admin is exported here instead.
export { applyClerkSnapshot } from './service/clerkResync';
export type { ClerkResyncSummary } from './service/clerkResync';
export { loadClerkSnapshot } from './service/clerkSnapshot';
