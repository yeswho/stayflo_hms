import { requireOrgContext, requireTenantPage } from '@/server/tenant';
import { Workspace } from '../Workspace';

type PropertyLayoutProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
  children: React.ReactNode;
};

/**
 * Property workspace (ADR-022). The slug is resolved inside the session's organization and checked
 * against the user's grants on every request; a miss is a 404. The shell is shared with the
 * organization pages (`../Workspace.tsx`).
 */
export default async function PropertyLayout(props: PropertyLayoutProps) {
  const { propertySlug } = await props.params;
  const ctx = await requireTenantPage(propertySlug);
  return (
    <Workspace org={await requireOrgContext()} property={ctx}>
      {props.children}
    </Workspace>
  );
}
