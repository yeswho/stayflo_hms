import { getLocalePrefix } from './I18nRouting';

// Property-scoped URLs are /[locale]/dashboard/[propertySlug]/… (ADR-022). Shared by proxy.ts (edge),
// the slug validation in the tenancy model and the /dashboard redirect, so it stays dependency-free.

export const PROPERTY_SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Group-level dashboard segments, existing and planned. A property can't use these as its slug. */
export const RESERVED_PROPERTY_SLUGS: ReadonlySet<string> = new Set([
  'admin',
  'billing',
  'branding',
  'guests',
  'imports',
  'new',
  'onboarding',
  'organization-profile',
  'properties',
  'reports',
  'settings',
  'setup',
  'staff',
  'user-profile',
]);

/** Remembers the last property visited, per organization. Only picks the /dashboard redirect target. */
export const LAST_PROPERTY_COOKIE = 'stayflo_last_property';

/** The property slug in a dashboard path, or null for group-level and other pages. */
export function propertySlugFromPath(pathname: string): string | null {
  const rest = pathname.slice(getLocalePrefix(pathname).length);
  const [, dashboard, segment] = rest.split('/');
  if (dashboard !== 'dashboard' || !segment || RESERVED_PROPERTY_SLUGS.has(segment) || !PROPERTY_SLUG_PATTERN.test(segment)) {
    return null;
  }
  return segment;
}

export function encodeLastProperty(orgId: string, slug: string): string {
  return `${orgId}:${slug}`;
}

/** The remembered slug, if it was stored for this organization. */
export function decodeLastProperty(value: string | undefined, orgId: string): string | null {
  if (!value?.startsWith(`${orgId}:`)) {
    return null;
  }
  const slug = value.slice(orgId.length + 1);
  return PROPERTY_SLUG_PATTERN.test(slug) && !RESERVED_PROPERTY_SLUGS.has(slug) ? slug : null;
}
