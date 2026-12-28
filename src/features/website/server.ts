// The website feature's server-only API for other features in the app (ARCHITECTURE §4): finding a published
// site by its address (ADR-031). Not for the worker, which has no app database client.
export type { SiteRef } from './queries';
export { resolveSite } from './queries';
