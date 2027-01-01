// Role-based access control (ARCHITECTURE §5.3, ADR-003). The matrix is exactly PRD §3, which
// rbac.test.ts parses and compares. Pure and dependency-free: used by action(), by server pages to
// decide what to render, by the <Can> client component, and (for PROPERTY_ROLES) by the Drizzle schema.

/** Clerk organization roles. `org:admin` holds every permission on every property. */
export const ORG_ROLE = {
  ADMIN: 'org:admin',
  MEMBER: 'org:member',
} as const;

export type OrgRole = (typeof ORG_ROLE)[keyof typeof ORG_ROLE];

/** Per-property roles stored in property_member (PRD §3 columns GM … STK). */
export const PROPERTY_ROLES = [
  'general_manager',
  'front_office_manager',
  'front_desk',
  'hk_supervisor',
  'hk_attendant',
  'accountant',
  'night_auditor',
  'revenue_manager',
  'read_only',
  'kitchen_staff',
  'waiter',
  // Keeps the stores (Unit 15.4): receives stock on vendors' bills, issues it, counts it
  'storekeeper',
] as const;

export type PropertyRole = (typeof PROPERTY_ROLES)[number];

export const PERMISSIONS = [
  'org.billing.manage',
  'org.branding.manage',
  // Group consolidation (Unit 11.4): every property's figures in one currency, so the org admin's only
  'group.reports.read',
  'group.fx.manage',
  'property.settings.manage',
  'staff.manage',
  'import.manage',
  'inventory.manage',
  'rates.read',
  'rates.manage',
  'guest.read',
  'guest.manage',
  'guest.pii.read',
  'reservation.read',
  'reservation.create',
  'reservation.modify',
  'reservation.cancel',
  'reservation.override_rate',
  // Sell past capacity on purpose: an OTA booking that doesn't fit (Unit 9.4)
  'reservation.overbook',
  'reservation.no_show',
  // Group blocks (Unit 12.1): hold rooms for a group, its deposit schedule and release; picking up is reservation.create
  'group_block.read',
  'group_block.manage',
  // Halls and events (Units 14.2–14.4, FR-27, planned): granted now so the matrix matches PRD §3
  'event.read',
  'event.manage',
  'event.discount',
  'room.assign',
  'frontdesk.checkin',
  'frontdesk.checkout',
  'hk.read',
  'hk.update_status',
  'hk.assign',
  'room.block',
  'maintenance.create',
  'maintenance.manage',
  'folio.read',
  'folio.post',
  'folio.transfer',
  'folio.routing',
  'folio.reverse',
  'folio.settle_with_balance',
  'payment.collect',
  'payment.refund',
  'invoice.issue',
  'invoice.credit_note',
  'accounting.read',
  'accounting.manage',
  'payment_provider.manage',
  'city_ledger.read',
  'city_ledger.transfer',
  'city_ledger.manage',
  'city_ledger.payment',
  'city_ledger.write_off',
  // Money out (P15, FR-28): vendors and what the hotel owes them (Unit 15.1), quick expenses (Unit 15.2), the
  // cash drawer (Unit 15.3). Granted from Unit 15.1 so the matrix matches PRD §3
  'payables.read',
  'payables.manage',
  'payables.pay',
  'expense.record',
  'expense.approve',
  'cash.count',
  'cash.transfer',
  // Stores (Unit 15.4, FR-28.4): stock on hand, items and stores, issues, counts; requests from the kitchen
  // are Unit 15.5's, granted now so the matrix matches PRD §3
  'stores.read',
  'stores.manage',
  'stores.issue',
  'stores.count',
  'stores.request',
  // OTA channel manager (Unit 9.1): connect the property to the partner, later mapping and sync
  'channel.manage',
  'night_audit.run',
  'reports.read',
  // Restaurant & kitchen (PRD M20, Unit 5.1)
  'menu.read',
  'menu.manage',
  'menu.availability',
  'room_qr.manage',
  'kot.read',
  'kot.order',
  'kot.prepare',
  'kot.cancel',
  'kot.deliver',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const FRONT_DESK_RESERVATIONS: Permission[] = [
  'reservation.read',
  'reservation.create',
  'reservation.modify',
  'reservation.cancel',
];
const FOLIO_POSTING: Permission[] = ['folio.post', 'folio.transfer', 'folio.routing'];

/** Group-wide permissions no property role holds: only the org admin (who holds every permission). */
const GROUP_ONLY: ReadonlySet<Permission> = new Set<Permission>(['org.billing.manage', 'org.branding.manage', 'group.reports.read', 'group.fx.manage']);

export const ROLE_PERMISSIONS: Record<PropertyRole, ReadonlySet<Permission>> = {
  // Group-wide settings stay with the org admin: a GM runs one property
  general_manager: new Set(PERMISSIONS.filter(p => !GROUP_ONLY.has(p))),
  front_office_manager: new Set<Permission>([
    'group_block.read',
    'group_block.manage',
    'event.read',
    'event.manage',
    'event.discount',
    'rates.read',
    'guest.read',
    'guest.manage',
    'guest.pii.read',
    ...FRONT_DESK_RESERVATIONS,
    'reservation.override_rate',
    'reservation.overbook',
    'reservation.no_show',
    'room.assign',
    'frontdesk.checkin',
    'frontdesk.checkout',
    'hk.read',
    'hk.update_status',
    'room.block',
    'maintenance.create',
    'folio.read',
    ...FOLIO_POSTING,
    'folio.reverse',
    'folio.settle_with_balance',
    'payment.collect',
    'invoice.issue',
    'city_ledger.read',
    'city_ledger.transfer',
    'expense.record',
    'cash.count',
    'reports.read',
    'menu.read',
    'menu.availability',
    'room_qr.manage',
    'kot.read',
    'kot.order',
    'kot.cancel',
    'kot.deliver',
  ]),
  front_desk: new Set<Permission>([
    'group_block.read',
    'event.read',
    'event.manage',
    'rates.read',
    'guest.read',
    'guest.manage',
    'guest.pii.read',
    ...FRONT_DESK_RESERVATIONS,
    'room.assign',
    'frontdesk.checkin',
    'frontdesk.checkout',
    'hk.read',
    'maintenance.create',
    'folio.read',
    ...FOLIO_POSTING,
    'payment.collect',
    'invoice.issue',
    'city_ledger.transfer',
    'expense.record',
    'cash.count',
    'menu.read',
    'kot.read',
    'kot.order',
  ]),
  hk_supervisor: new Set<Permission>([
    'reservation.read',
    'hk.read',
    'hk.update_status',
    'hk.assign',
    'room.block',
    'maintenance.create',
    'maintenance.manage',
  ]),
  hk_attendant: new Set<Permission>(['hk.read', 'hk.update_status', 'maintenance.create']),
  accountant: new Set<Permission>([
    'group_block.read',
    'event.read',
    'rates.read',
    'guest.read',
    'reservation.read',
    'folio.read',
    'folio.reverse',
    'payment.refund',
    'invoice.issue',
    'invoice.credit_note',
    'accounting.read',
    'accounting.manage',
    'payment_provider.manage',
    'city_ledger.read',
    'city_ledger.manage',
    'city_ledger.payment',
    'city_ledger.write_off',
    'payables.read',
    'payables.manage',
    'payables.pay',
    'expense.record',
    'expense.approve',
    'cash.count',
    'cash.transfer',
    'night_audit.run',
    'reports.read',
    'menu.read',
    'stores.read',
    'stores.manage',
    'stores.count',
  ]),
  night_auditor: new Set<Permission>([
    'group_block.read',
    'event.read',
    'rates.read',
    'guest.read',
    'guest.pii.read',
    'reservation.read',
    'reservation.no_show',
    'frontdesk.checkin',
    'frontdesk.checkout',
    'hk.read',
    'folio.read',
    ...FOLIO_POSTING,
    'payment.collect',
    'invoice.issue',
    'city_ledger.read',
    'city_ledger.transfer',
    'payables.read',
    'expense.record',
    'cash.count',
    'accounting.read',
    'night_audit.run',
    'reports.read',
    'menu.read',
    'kot.read',
  ]),
  revenue_manager: new Set<Permission>(['rates.read', 'rates.manage', 'guest.read', 'reservation.read', 'group_block.read', 'group_block.manage', 'event.read', 'reports.read']),
  read_only: new Set<Permission>([
    'group_block.read',
    'event.read',
    'rates.read',
    'guest.read',
    'reservation.read',
    'hk.read',
    'folio.read',
    'accounting.read',
    'city_ledger.read',
    'payables.read',
    'reports.read',
    'menu.read',
    'kot.read',
    'stores.read',
  ]),
  // Kitchen and service staff see orders and the menu only (the order carries the room and guest name); the
  // kitchen asks the stores for stock (Unit 15.5)
  kitchen_staff: new Set<Permission>(['menu.read', 'menu.availability', 'kot.read', 'kot.prepare', 'kot.cancel', 'stores.request']),
  waiter: new Set<Permission>(['menu.read', 'kot.read', 'kot.order', 'kot.deliver']),
  // The storekeeper receives stock on vendors' bills (so records bills, but doesn't pay them), issues and counts it
  storekeeper: new Set<Permission>(['stores.read', 'stores.manage', 'stores.issue', 'stores.count', 'payables.read', 'payables.manage']),
};

/** Permissions a role holds only for records assigned to the user ("own" in PRD §3). Services filter by owner. */
export const OWN_RECORDS_ONLY: Partial<Record<PropertyRole, ReadonlySet<Permission>>> = {
  hk_attendant: new Set<Permission>(['hk.read', 'hk.update_status']),
};

/** Destructive financial and access actions support staff may not perform while impersonating (PRD §3). */
const BLOCKED_WHILE_IMPERSONATING: ReadonlySet<Permission> = new Set<Permission>([
  'payment.refund',
  'night_audit.run',
  'invoice.credit_note',
  'city_ledger.write_off',
  'staff.manage',
]);

/** What permission checks need to know about a user. Every server context satisfies it, and it is safe to pass to client components. */
export type Access = {
  orgRole: string | null;
  impersonatorUserId: string | null;
  /** The user's role on each property they were granted (org-level view). */
  grants?: ReadonlyArray<{ propertyId: string; role: PropertyRole }>;
  /** Set on property-scoped contexts: the current property and the user's role there (null for an org admin without a grant). */
  propertyId?: string;
  role?: PropertyRole | null;
};

function blockedByImpersonation(access: Access, permission: Permission) {
  return access.impersonatorUserId !== null && BLOCKED_WHILE_IMPERSONATING.has(permission);
}

function roleHas(role: PropertyRole | null | undefined, permission: Permission) {
  return role != null && ROLE_PERMISSIONS[role].has(permission);
}

/**
 * Whether the user may use `permission` here. Authoritative in action(); UI checks are cosmetic.
 * - Property context: the user's role on that property.
 * - Org context (no property): any of the user's property roles (ARCHITECTURE §3.1). Services that act
 *   on one property must also check `canOnProperty`.
 */
export function can(access: Access, permission: Permission): boolean {
  if (blockedByImpersonation(access, permission)) {
    return false;
  }
  if (access.orgRole === ORG_ROLE.ADMIN) {
    return true;
  }
  if (access.propertyId !== undefined) {
    return roleHas(access.role, permission);
  }
  return (access.grants ?? []).some(grant => roleHas(grant.role, permission));
}

/** Whether the user may use `permission` on a specific property, from either an org or a property context. */
export function canOnProperty(access: Access, propertyId: string, permission: Permission): boolean {
  if (blockedByImpersonation(access, permission)) {
    return false;
  }
  if (access.orgRole === ORG_ROLE.ADMIN) {
    return true;
  }
  if (access.propertyId === propertyId) {
    return roleHas(access.role, permission);
  }
  return roleHas(access.grants?.find(grant => grant.propertyId === propertyId)?.role, permission);
}

/** Whether a granted permission is limited to the user's own records (e.g. HK attendants and their tasks). */
export function isOwnRecordsOnly(access: Access, permission: Permission): boolean {
  if (access.orgRole === ORG_ROLE.ADMIN || !access.role) {
    return false;
  }
  return OWN_RECORDS_ONLY[access.role]?.has(permission) ?? false;
}

/** Roles a user may grant on a property: everything for org admins, everything below GM for a GM (PRD FR-2.2). */
export function grantableRoles(access: Access, propertyId: string): PropertyRole[] {
  if (!canOnProperty(access, propertyId, 'staff.manage')) {
    return [];
  }
  return access.orgRole === ORG_ROLE.ADMIN
    ? [...PROPERTY_ROLES]
    : PROPERTY_ROLES.filter(role => role !== 'general_manager');
}
