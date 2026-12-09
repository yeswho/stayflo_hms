import type { OrgRole } from '@/server/rbac';

declare global {
  // Types Clerk's has({ role }) checks. StayFlo uses no Clerk custom permissions: permissions live in src/server/rbac.ts.
  // eslint-disable-next-line ts/consistent-type-definitions
  interface ClerkAuthorization {
    permission: never;
    role: OrgRole;
  }
}
