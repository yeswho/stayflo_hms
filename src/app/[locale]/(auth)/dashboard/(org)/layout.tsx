import type { TenantContext } from '@/server/tenant';
import { setRequestLocale } from 'next-intl/server';
import { cookies } from 'next/headers';
import { getAccessibleProperties } from '@/features/tenancy/queries';
import { decodeLastProperty, LAST_PROPERTY_COOKIE } from '@/libs/PropertyRouting';
import { DomainError } from '@/server/errors';
import { requireOrgContext, requireTenant } from '@/server/tenant';
import { Workspace } from '../Workspace';

/**
 * Organization pages (home, properties, guests, staff, organization and user settings) in the same shell
 * as a property, so the sidebar never disappears. Its property links point at the property the user last
 * worked in (the proxy's cookie, only a hint: it must be one of their properties), else their first one.
 */
export default async function OrganizationLayout(props: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const org = await requireOrgContext();
  const properties = await getAccessibleProperties(org);
  const remembered = decodeLastProperty((await cookies()).get(LAST_PROPERTY_COOKIE)?.value, org.orgId);
  const home = properties.find(p => p.slug === remembered) ?? properties[0];

  let property: TenantContext | null = null;
  if (home) {
    try {
      property = await requireTenant(home.slug);
    } catch (error) {
      // Deactivated or lost access since the list was read: show the organization links only
      if (!(error instanceof DomainError)) {
        throw error;
      }
    }
  }

  return <Workspace org={org} property={property}>{props.children}</Workspace>;
}
