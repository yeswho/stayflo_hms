'use client';

import type { Access, Permission } from '@/server/rbac';
import { can, canOnProperty } from '@/server/rbac';

/**
 * Renders `children` only when the user holds `permission` (on `propertyId`, if given).
 * Cosmetic only (PRD FR-2.3): the matching action() check is authoritative.
 */
export function Can(props: {
  access: Access;
  permission: Permission;
  propertyId?: string;
  children: React.ReactNode;
}) {
  const allowed = props.propertyId
    ? canOnProperty(props.access, props.propertyId, props.permission)
    : can(props.access, props.permission);

  return allowed ? props.children : null;
}
