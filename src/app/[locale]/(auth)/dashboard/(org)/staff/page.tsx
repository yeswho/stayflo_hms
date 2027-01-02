import type { Metadata } from 'next';
import type { StaffMemberRow, StaffPropertyColumn } from '@/features/tenancy/components/StaffTable';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { PageMessage } from '@/features/dashboard/PageMessage';
import { setPropertyRole } from '@/features/tenancy/actions';
import { syncMembersFromClerk } from '@/features/tenancy/clerkResync';
import { ClerkSyncButton } from '@/features/tenancy/components/ClerkSyncButton';
import { StaffTable } from '@/features/tenancy/components/StaffTable';
import { getStaffOverview } from '@/features/tenancy/queries';
import { can, grantableRoles, ORG_ROLE } from '@/server/rbac';
import { requireOrgContext } from '@/server/tenant';

type StaffPageProps = {
  params: Promise<{ locale: string }>;
};

export async function generateMetadata(props: StaffPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'StaffPage' });

  return { title: t('title_bar') };
}

export default async function StaffPage(props: StaffPageProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'StaffPage' });
  const ctx = await requireOrgContext();

  const titleBar = <PageHeader help={<PageGuide page="staff" />} title={t('title_bar')} description={t('title_bar_description')} />;

  if (!can(ctx, 'staff.manage')) {
    return (
      <>
        {titleBar}
        <PageMessage
          icon={(
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" strokeLinecap="round" strokeLinejoin="round">
              <path d="M0 0h24v24H0z" stroke="none" />
              <path d="M5 13a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM8 11V7a4 4 0 1 1 8 0v4" />
            </svg>
          )}
          title={t('no_access_title')}
          description={t('no_access_description')}
          button={null}
        />
      </>
    );
  }

  const { members, properties, grants } = await getStaffOverview(ctx);
  const isOrgAdmin = ctx.orgRole === ORG_ROLE.ADMIN;

  const rows: StaffMemberRow[] = members.map(member => ({
    userId: member.userId,
    name: member.displayName ?? member.email ?? member.userId,
    email: member.email,
    isOrgAdmin: member.clerkRole === ORG_ROLE.ADMIN,
    isSelf: member.userId === ctx.userId,
    roles: Object.fromEntries(grants.filter(g => g.userId === member.userId).map(g => [g.propertyId, g.role])),
  }));
  const columns: StaffPropertyColumn[] = properties.map(p => ({
    id: p.id,
    name: p.name,
    grantable: grantableRoles(ctx, p.id),
  }));

  return (
    <>
      <PageHeader
        title={t('title_bar')}
        description={t('title_bar_description')}
        help={<PageGuide page="staff" />}
        actions={isOrgAdmin && <ClerkSyncButton sync={syncMembersFromClerk} />}
      />
      {/* Keyed on the member list so a sync (router.refresh) remounts it with the new members */}
      <StaffTable key={rows.map(row => row.userId).join()} members={rows} properties={columns} setPropertyRole={setPropertyRole} />
    </>
  );
}
