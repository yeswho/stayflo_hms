import type { ActionEntry } from './actionCatalogModel';
import type { Permission } from '@/server/rbac';
import { platformRolesWith } from '@/server/platform';
import { PROPERTY_ROLES, ROLE_PERMISSIONS } from '@/server/rbac';
import catalog from './actionCatalog.json';
import 'server-only';

// Every server action and server function the app exposes, for /admin (ARCHITECTURE §8.3): what it is, what
// it takes, who may run it and where it lives. The JSON is generated from the source (`npm run gen:actions`).

export type CatalogEntry = ActionEntry & {
  /**
   * Who may run it: property roles (org admins always may) for a staff action, platform roles for a platform
   * one; empty for guest actions and functions, which check access themselves.
   */
  roles: string[];
};

export function actionCatalog(): CatalogEntry[] {
  return (catalog as ActionEntry[]).map(entry => ({
    ...entry,
    roles: !entry.permission
      ? []
      : entry.kind === 'platform'
        ? platformRolesWith(entry.permission)
        : PROPERTY_ROLES.filter(role => ROLE_PERMISSIONS[role].has(entry.permission as Permission)),
  }));
}
