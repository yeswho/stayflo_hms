import type { Metadata } from 'next';
import type { NavGroup } from '@/features/dashboard/WorkspaceNav';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { cookies } from 'next/headers';
import { SIDEBAR_COOKIE, WorkspaceDrawer, WorkspaceSidebar } from '@/features/dashboard/WorkspaceNav';
import { AdminHeader } from '@/features/platform/components/AdminHeader';
import { platformCan, requirePlatform } from '@/server/platform';

type AdminLayoutProps = { children: React.ReactNode; params: Promise<{ locale: string }> };

export async function generateMetadata(props: AdminLayoutProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'AdminLayout' });
  return { title: t('meta_title'), robots: { index: false, follow: false } };
}

/**
 * StayFlo staff only (ADR-020): outside the tenant guard, gated by Clerk `publicMetadata.platformRole`. Anyone
 * else gets a 404, so the area doesn't reveal itself. Pages check their own permission again.
 */
export default async function AdminLayout(props: AdminLayoutProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const ctx = await requirePlatform();
  const t = await getTranslations({ locale, namespace: 'AdminLayout' });
  const collapsed = (await cookies()).get(SIDEBAR_COOKIE)?.value === 'collapsed';
  // Each page checks its own permission again; the list only hides what the role can't open
  const groups: NavGroup[] = [
    {
      id: 'platform',
      label: t('group_platform'),
      items: [
        { href: '/admin', label: t('overview'), icon: 'admin-overview' as const },
        ...(platformCan(ctx, 'platform.queue.read') ? [{ href: '/admin/queues', label: t('queues'), icon: 'queues' as const }] : []),
      ],
    },
    {
      id: 'tenants',
      label: t('group_tenants'),
      items: [
        ...(platformCan(ctx, 'platform.tenant.read') ? [{ href: '/admin/organizations', label: t('organizations'), icon: 'organizations' as const }] : []),
        ...(platformCan(ctx, 'platform.tenant.read') ? [{ href: '/admin/users', label: t('users'), icon: 'users' as const }] : []),
        ...(platformCan(ctx, 'platform.audit.read') ? [{ href: '/admin/audit', label: t('audit'), icon: 'audit' as const }] : []),
      ],
    },
    {
      id: 'settings',
      label: t('group_settings'),
      items: platformCan(ctx, 'platform.settings.read') ? [{ href: '/admin/settings/storage', label: t('storage'), icon: 'storage' as const }] : [],
    },
  ].filter(group => group.items.length > 0);

  return (
    <div className="min-h-dvh">
      <AdminHeader
        role={ctx.platformRole}
        menu={<WorkspaceDrawer groups={groups} title={t('platform')} status={t(`role_${ctx.platformRole}`)} />}
      />
      <div className="flex">
        <WorkspaceSidebar groups={groups} collapsed={collapsed} />
        <main
          id="main"
          className="
            min-w-0 flex-1 px-3 py-6
            sm:px-6
          "
        >
          <div className="mx-auto w-full max-w-[1440px]">{props.children}</div>
        </main>
      </div>
    </div>
  );
}

export const dynamic = 'force-dynamic';
