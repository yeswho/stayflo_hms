import type { Access, Permission, PropertyRole } from './rbac';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  can,
  canOnProperty,
  grantableRoles,
  isOwnRecordsOnly,
  OWN_RECORDS_ONLY,
  PERMISSIONS,
  PROPERTY_ROLES,
  ROLE_PERMISSIONS,
} from './rbac';

// --- PRD §3 parity: the matrix in code must equal the table in docs/PRD.md ---

const COLUMN_ROLES: Record<string, PropertyRole | 'org_admin'> = {
  OA: 'org_admin',
  GM: 'general_manager',
  FOM: 'front_office_manager',
  FD: 'front_desk',
  HKS: 'hk_supervisor',
  HKA: 'hk_attendant',
  ACC: 'accountant',
  NA: 'night_auditor',
  RM: 'revenue_manager',
  RO: 'read_only',
  KIT: 'kitchen_staff',
  WTR: 'waiter',
  STK: 'storekeeper',
};

/** Expands a permission cell such as "`reservation.create` / `.modify` / `.cancel`" or "`folio.post` / `.transfer` / routing". */
function expandPermissionCell(cell: string): string[] {
  const parts = cell.replace(/\(.*?\)/g, '').split('/').map(part => part.trim().replaceAll('`', ''));
  const first = parts[0]!;
  const prefix = first.slice(0, first.lastIndexOf('.'));
  return parts.map((part) => {
    if (part === first) {
      return part;
    }
    return part.startsWith('.') ? `${prefix}${part}` : `${prefix}.${part}`;
  });
}

function parsePrdMatrix() {
  const prd = readFileSync(path.resolve(import.meta.dirname, '../../docs/PRD.md'), 'utf8');
  const section = prd.slice(prd.indexOf('## 3. Roles & permission matrix'), prd.indexOf('## 4.'));
  const lines = section.split('\n').filter(line => line.startsWith('|'));
  const header = lines[0]!.split('|').slice(2, -1).map(c => c.trim());
  const rows = lines.slice(2).map(line => line.split('|').slice(1, -1).map(c => c.trim()));

  const granted = new Map<string, Set<string>>(header.map(col => [COLUMN_ROLES[col]!, new Set()]));
  const own = new Map<string, Set<string>>(header.map(col => [COLUMN_ROLES[col]!, new Set()]));
  const permissions: string[] = [];

  for (const [permissionCell, ...cells] of rows) {
    const names = expandPermissionCell(permissionCell!);
    permissions.push(...names);
    cells.forEach((cell, i) => {
      const role = COLUMN_ROLES[header[i]!]!;
      if (cell === '✓' || cell === 'own') {
        names.forEach(name => granted.get(role)!.add(name));
      }
      if (cell === 'own') {
        names.forEach(name => own.get(role)!.add(name));
      }
    });
  }

  return { header, permissions, granted, own };
}

describe('permission matrix matches PRD §3', () => {
  const prd = parsePrdMatrix();

  it('has the same roles as the PRD columns', () => {
    expect(prd.header.map(col => COLUMN_ROLES[col])).toEqual(['org_admin', ...PROPERTY_ROLES]);
  });

  it('has the same permissions as the PRD rows', () => {
    expect([...PERMISSIONS].sort()).toEqual([...prd.permissions].sort());
  });

  it('gives the org admin column every permission', () => {
    expect([...prd.granted.get('org_admin')!].sort()).toEqual([...PERMISSIONS].sort());
  });

  it.each(PROPERTY_ROLES)('grants %s exactly its PRD permissions', (role) => {
    expect([...ROLE_PERMISSIONS[role]].sort()).toEqual([...prd.granted.get(role)!].sort());
  });

  it.each(PROPERTY_ROLES)('limits %s to own records exactly where the PRD says "own"', (role) => {
    expect([...(OWN_RECORDS_ONLY[role] ?? [])].sort()).toEqual([...prd.own.get(role)!].sort());
  });
});

// --- Checks ---

const P1 = 'property-1';
const P2 = 'property-2';
const admin: Access = { orgRole: 'org:admin', impersonatorUserId: null };
const member = (grants: Access['grants']): Access => ({ orgRole: 'org:member', impersonatorUserId: null, grants });
const atProperty = (role: PropertyRole | null, extra: Partial<Access> = {}): Access =>
  ({ orgRole: 'org:member', impersonatorUserId: null, propertyId: P1, role, ...extra });

describe('can', () => {
  it('allows an org admin everything', () => {
    expect(PERMISSIONS.every(p => can(admin, p))).toBe(true);
  });

  it('uses the role on the current property in a property context', () => {
    expect(can(atProperty('front_desk'), 'reservation.create')).toBe(true);
    expect(can(atProperty('front_desk'), 'payment.refund')).toBe(false);
    expect(can(atProperty(null), 'reservation.read')).toBe(false);
  });

  it('uses any of the user\'s property roles in an org context', () => {
    const user = member([{ propertyId: P1, role: 'read_only' }, { propertyId: P2, role: 'general_manager' }]);

    expect(can(user, 'staff.manage')).toBe(true);
    expect(can(member([]), 'guest.read')).toBe(false);
  });

  it.each<Permission>(['payment.refund', 'night_audit.run', 'invoice.credit_note', 'staff.manage'])(
    'blocks %s while impersonating, even for an org admin',
    (permission) => {
      expect(can({ ...admin, impersonatorUserId: 'user_support' }, permission)).toBe(false);
    },
  );

  it('allows other permissions while impersonating', () => {
    expect(can({ ...admin, impersonatorUserId: 'user_support' }, 'reservation.create')).toBe(true);
  });
});

describe('canOnProperty', () => {
  const gmAtP1 = member([{ propertyId: P1, role: 'general_manager' }, { propertyId: P2, role: 'front_desk' }]);

  it('checks the role on that specific property', () => {
    expect(canOnProperty(gmAtP1, P1, 'staff.manage')).toBe(true);
    expect(canOnProperty(gmAtP1, P2, 'staff.manage')).toBe(false);
    expect(canOnProperty(gmAtP1, 'property-3', 'reservation.read')).toBe(false);
  });

  it('works from a property context for the current property', () => {
    expect(canOnProperty(atProperty('front_desk'), P1, 'reservation.create')).toBe(true);
  });
});

describe('isOwnRecordsOnly', () => {
  it('limits HK attendants to their own tasks and nobody else', () => {
    expect(isOwnRecordsOnly(atProperty('hk_attendant'), 'hk.update_status')).toBe(true);
    expect(isOwnRecordsOnly(atProperty('hk_supervisor'), 'hk.update_status')).toBe(false);
    expect(isOwnRecordsOnly(admin, 'hk.update_status')).toBe(false);
  });
});

describe('restaurant roles (PRD FR-20.1)', () => {
  it('lets the kitchen cook and mark items sold out, but not set prices, take orders or deliver', () => {
    const cook = atProperty('kitchen_staff');

    expect(['kot.read', 'kot.prepare', 'kot.cancel', 'menu.availability'].every(p => can(cook, p as Permission))).toBe(true);
    expect(['menu.manage', 'kot.order', 'kot.deliver'].some(p => can(cook, p as Permission))).toBe(false);
  });

  it('lets a waiter take and deliver orders without folio posting rights', () => {
    const waiter = atProperty('waiter');

    expect(['kot.order', 'kot.deliver', 'menu.read'].every(p => can(waiter, p as Permission))).toBe(true);
    expect(['folio.post', 'kot.prepare', 'menu.availability'].some(p => can(waiter, p as Permission))).toBe(false);
  });

  it.each<PropertyRole>(['kitchen_staff', 'waiter'])('gives %s no guest, folio, reservation or rate access', (role) => {
    const prefixes = ['guest.', 'folio.', 'reservation.', 'rates.', 'payment.', 'invoice.'];

    expect([...ROLE_PERMISSIONS[role]].filter(p => prefixes.some(prefix => p.startsWith(prefix)))).toEqual([]);
  });

  it('lets a GM grant both restaurant roles', () => {
    const gm = member([{ propertyId: P1, role: 'general_manager' }]);

    expect(grantableRoles(gm, P1)).toEqual(expect.arrayContaining(['kitchen_staff', 'waiter']));
  });
});

describe('grantableRoles (PRD FR-2.2)', () => {
  it('lets an org admin grant every role, including GM', () => {
    expect(grantableRoles(admin, P1)).toEqual([...PROPERTY_ROLES]);
  });

  it('lets a GM grant every role except GM, only on their property', () => {
    const gm = member([{ propertyId: P1, role: 'general_manager' }]);

    expect(grantableRoles(gm, P1)).not.toContain('general_manager');
    expect(grantableRoles(gm, P1)).toHaveLength(PROPERTY_ROLES.length - 1);
    expect(grantableRoles(gm, P2)).toEqual([]);
  });

  it('lets nobody else grant roles', () => {
    expect(grantableRoles(member([{ propertyId: P1, role: 'front_office_manager' }]), P1)).toEqual([]);
  });
});
