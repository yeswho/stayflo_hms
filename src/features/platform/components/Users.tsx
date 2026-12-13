import type { UserDetail as Detail, Paged, UserFilters, UserRow } from '../tenantModel';
import type { PropertyRole } from '@/server/rbac';
import { useTranslations } from 'next-intl';
import { PageHeader } from '@/components/PageHeader';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Link } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { filterHref } from '../tenantModel';
import { adminLink, ORG_TONE } from './adminWords';
import { AuditTable } from './AuditTable';
import { Pager } from './OrgList';

/** /admin/users: everyone the Clerk mirror knows, across every hotel group, by name, email or user id. */
export function UserList(props: { page: Paged<UserRow>; filters: UserFilters }) {
  const t = useTranslations('AdminUsers');
  const { page, filters } = props;
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <form
        method="get"
        role="search"
        className="mb-4 flex flex-wrap items-end gap-2"
      >
        <label className="
          grow
          sm:max-w-sm
        "
        >
          <span className="sr-only">{t('search_label')}</span>
          <Input name="q" type="search" defaultValue={filters.q ?? ''} placeholder={t('search_placeholder')} />
        </label>
        <Button type="submit" variant="outline">{t('search')}</Button>
      </form>
      {page.rows.length === 0
        ? (
            <p className="
              rounded-lg border bg-card px-4 py-6 text-sm text-muted-foreground
            "
            >
              {filters.q ? t('none_match') : t('none')}
            </p>
          )
        : (
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full min-w-2xl text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="text-left">
                    <th scope="col" className="px-3 py-2 font-medium">{t('col_person')}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t('col_groups')}</th>
                  </tr>
                </thead>
                <tbody>
                  {page.rows.map(user => (
                    <tr key={user.userId} className="border-t align-top">
                      <th
                        scope="row"
                        className="px-3 py-2 text-left font-normal"
                      >
                        <Link
                          href={`/admin/users/${user.userId}`}
                          className={cn(adminLink, `font-medium`)}
                        >
                          {user.name ?? user.userId}
                        </Link>
                        <span className="block text-xs text-muted-foreground">
                          {user.email ?? (
                            <span className="num">
                              {user.userId}
                            </span>
                          )}
                        </span>
                      </th>
                      <td className="px-3 py-2">
                        <ul className="space-y-0.5">
                          {user.orgs.map(org => (
                            <li
                              key={org.id}
                              className={cn(org.memberStatus === 'removed' && `
                                text-muted-foreground
                              `)}
                            >
                              <Link href={`/admin/organizations/${org.id}`} className={adminLink}>{org.name}</Link>
                              <span className="text-xs text-muted-foreground">{` · ${org.clerkRole === 'org:admin' ? t('role_admin') : t('role_member')}`}</span>
                              {org.memberStatus === 'removed' && (
                                <span className="text-xs">
                                  {` · ${t('removed')}`}
                                </span>
                              )}
                              {org.status !== 'active' && (
                                <StatusBadge
                                  tone={ORG_TONE[org.status]}
                                  className="ml-2"
                                >
                                  {t(`org_${org.status}`)}
                                </StatusBadge>
                              )}
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      <Pager first={Boolean(filters.after)} next={page.next} href={after => filterHref('/admin/users', { q: filters.q }, after)} />
    </>
  );
}

/** /admin/users/[userId]: one person's groups, their roles on each property, and what they did lately. */
export function UserDetail(props: { user: Detail }) {
  const t = useTranslations('AdminUsers');
  const roleName = useTranslations('StaffPage');
  const { user } = props;
  return (
    <>
      <p className="mb-2 text-sm">
        <Link
          href="/admin/users"
          className={cn(adminLink, `text-muted-foreground`)}
        >
          {t('back')}
        </Link>
      </p>
      <PageHeader
        title={user.name ?? user.userId}
        description={<span className="num">{user.email ? `${user.email} · ${user.userId}` : user.userId}</span>}
      />
      <section aria-labelledby="user-groups" className="mb-8">
        <h2 id="user-groups" className="mb-2 text-sm font-medium">{t('groups', { count: user.orgs.length })}</h2>
        <div className="overflow-x-auto rounded-lg border bg-card">
          <table className="w-full min-w-2xl text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="text-left">
                <th scope="col" className="px-3 py-2 font-medium">{t('col_group')}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t('col_org_role')}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t('col_property_roles')}</th>
              </tr>
            </thead>
            <tbody>
              {user.orgs.map((org) => {
                const roles = user.roles.filter(role => role.orgId === org.id);
                return (
                  <tr
                    key={org.id}
                    className={cn('border-t align-top', org.memberStatus === 'removed' && `
                      text-muted-foreground
                    `)}
                  >
                    <th scope="row" className="px-3 py-2 text-left font-normal">
                      <Link
                        href={`/admin/organizations/${org.id}`}
                        className={cn(adminLink, `font-medium`)}
                      >
                        {org.name}
                      </Link>
                      {org.status !== 'active' && (
                        <StatusBadge
                          tone={ORG_TONE[org.status]}
                          className="ml-2"
                        >
                          {t(`org_${org.status}`)}
                        </StatusBadge>
                      )}
                      {org.memberStatus === 'removed' && (
                        <span className="block text-xs">
                          {t('removed')}
                        </span>
                      )}
                    </th>
                    <td className="px-3 py-2">{org.clerkRole === 'org:admin' ? t('role_admin') : t('role_member')}</td>
                    <td className="px-3 py-2 text-xs">
                      {roles.length === 0
                        ? <span className="text-muted-foreground">{org.clerkRole === 'org:admin' ? t('all_properties') : t('no_roles')}</span>
                        : roles.map(role => (
                            <span
                              key={`${role.propertySlug}-${role.role}`}
                              className="block"
                            >
                              {`${role.propertyName}: ${roleName(`role_${role.role as PropertyRole}`)}`}
                            </span>
                          ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      <section aria-labelledby="user-audit">
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <h2 id="user-audit" className="text-sm font-medium">{t('recent_audit')}</h2>
          <Link
            href={`/admin/audit?actor=${user.userId}`}
            className={cn(adminLink, `text-sm`)}
          >
            {t('all_audit')}
          </Link>
        </div>
        <AuditTable rows={user.audit} showOrg empty={t('no_audit')} />
      </section>
    </>
  );
}
