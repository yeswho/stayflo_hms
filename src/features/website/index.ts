// Public API of the website feature for other features. Pure and safe in the worker and the browser: the
// content model. Server reads that open a tenant transaction are in server.ts (app only).
export { upgradeContent } from './content';
