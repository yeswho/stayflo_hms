import type { OrgDetail as Detail } from '../tenantModel';
import type { OrgActionCalls } from './OrgActions';
import type { PropertyRole } from '@/server/rbac';
import { useTranslations } from 'next-intl';
import { PageHeader } from '@/components/PageHeader';
import { StatusBadge } from '@/components/StatusBadge';
import { Link } from '@/libs/I18nNavigation';
import { daysBetween } from '@/utils/BusinessDate';
import { cn } from '@/utils/Helpers';
import { adminLink, ORG_TONE } from './adminWords';
import { AuditTable } from './AuditTable';
import { OrgActions } from './OrgActions';
import { utc } from './queueWords';

/**
 * /admin/organizations/[orgId]: one hotel group as support needs it. Its properties (with how far each
 * business date is from the calendar there), its members and their property roles, the latest audit entries,
 * and a superadmin's suspend, reactivate and re-sync.
 */
export function OrgDetail(props: { org: Detail; actions: OrgActionCalls | null }) {
  const t = useTranslations('AdminOrgs');
  const roleName = useTranslations('StaffPage');
  const { org } = props;
  return (
    <>
      <p className="mb-2 text-sm">
        <Link
          href="/admin/organizations"
          className={cn(adminLink, `text-muted-foreground`)}
        >
          {t('back')}
        </Link>
      </p>
      <PageHeader
        title={org.name}
        description={(
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <StatusBadge tone={ORG_TONE[org.status]}>{t(`status_${org.status}`)}</StatusBadge>
            <span className="num">{org.slug ? `${org.slug} · ${org.id}` : org.id}</span>
            <span>{t('created', { date: org.createdAt.slice(0, 10) })}</span>
          </span>
        )}
        actions={props.actions && org.status !== 'deleted' && <OrgActions orgId={org.id} orgName={org.name} status={org.status} actions={props.actions} />}
      />

      {org.suspension && (
        <p
          role="note"
          className="
            mb-6 rounded-md border border-signal-danger/40 bg-signal-danger/10
            px-4 py-3 text-sm
          "
        >
          <span className="font-medium">{t('suspended_since', { at: utc(org.suspension.at) })}</span>
          {' '}
          <span className="text-muted-foreground">
            {org.suspension.reason}
            {org.suspension.by && ` · ${t('suspended_by', { user: org.suspension.by })}`}
          </span>
        </p>
      )}

      <section aria-labelledby="org-properties" className="mb-8">
        <h2 id="org-properties" className="mb-2 text-sm font-medium">{t('properties', { count: org.properties.length })}</h2>
        {org.properties.length === 0
          ? (
              <p className="
                rounded-lg border bg-card px-4 py-6 text-sm
                text-muted-foreground
              "
              >
                {t('no_properties')}
              </p>
            )
          : (
              <div className="overflow-x-auto rounded-lg border bg-card">
                <table className="w-full min-w-2xl text-sm">
                  <thead className="text-xs text-muted-foreground">
                    <tr className="text-left">
                      <th scope="col" className="px-3 py-2 font-medium">{t('col_property')}</th>
                      <th scope="col" className="px-3 py-2 font-medium">{t('col_business_date')}</th>
                      <th
                        scope="col"
                        className="px-3 py-2 text-right font-medium"
                      >
                        {t('col_rooms')}
                      </th>
                      <th
                        scope="col"
                        className="px-3 py-2 text-right font-medium"
                      >
                        {t('col_in_house')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {org.properties.map((p) => {
                      const drift = daysBetween(p.today, p.businessDate);
                      return (
                        <tr
                          key={p.id}
                          className={cn('border-t', !p.active && `
                            text-muted-foreground
                          `)}
                        >
                          <th
                            scope="row"
                            className="px-3 py-2 text-left font-normal"
                          >
                            <span className="font-medium">{p.name}</span>
                            {!p.active && (
                              <StatusBadge
                                tone="neutral"
                                className="ml-2"
                              >
                                {t('inactive')}
                              </StatusBadge>
                            )}
                            <span className="
                              block num text-xs text-muted-foreground
                            "
                            >
                              {`${p.slug} · ${p.timezone}`}
                            </span>
                          </th>
                          <td className="px-3 py-2">
                            <span className="num">{p.businessDate}</span>
                            {drift !== 0 && p.active && (
                              <span className={cn('block text-xs', drift > 0
                                ? `text-signal-warn`
                                : drift < -1
                                  ? `text-signal-danger`
                                  : `text-muted-foreground`)}
                              >
                                {drift > 0 ? t('ahead', { count: drift }) : t('behind', { count: -drift })}
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right num">{p.rooms}</td>
                          <td className="px-3 py-2 text-right num">{p.inHouse}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
      </section>

      <section aria-labelledby="org-members" className="mb-8">
        <h2 id="org-members" className="mb-2 text-sm font-medium">{t('members', { count: org.members.filter(m => m.status === 'active').length })}</h2>
        {org.members.length === 0
          ? (
              <p className="
                rounded-lg border bg-card px-4 py-6 text-sm
                text-muted-foreground
              "
              >
                {t('no_members')}
              </p>
            )
          : (
              <div className="overflow-x-auto rounded-lg border bg-card">
                <table className="w-full min-w-2xl text-sm">
                  <thead className="text-xs text-muted-foreground">
                    <tr className="text-left">
                      <th scope="col" className="px-3 py-2 font-medium">{t('col_person')}</th>
                      <th scope="col" className="px-3 py-2 font-medium">{t('col_org_role')}</th>
                      <th scope="col" className="px-3 py-2 font-medium">{t('col_property_roles')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {org.members.map(m => (
                      <tr
                        key={m.userId}
                        className={cn('border-t align-top', m.status === 'removed' && `
                          text-muted-foreground
                        `)}
                      >
                        <th
                          scope="row"
                          className="px-3 py-2 text-left font-normal"
                        >
                          <Link
                            href={`/admin/users/${m.userId}`}
                            className={cn(adminLink, `font-medium`)}
                          >
                            {m.name ?? m.userId}
                          </Link>
                          {m.status === 'removed' && (
                            <StatusBadge
                              tone="neutral"
                              className="ml-2"
                            >
                              {t('removed')}
                            </StatusBadge>
                          )}
                          {m.email && (
                            <span className="
                              block text-xs text-muted-foreground
                            "
                            >
                              {m.email}
                            </span>
                          )}
                        </th>
                        <td className="px-3 py-2">{m.clerkRole === 'org:admin' ? t('role_admin') : t('role_member')}</td>
                        <td className="px-3 py-2 text-xs">
                          {m.roles.length === 0
                            ? <span className="text-muted-foreground">{m.clerkRole === 'org:admin' ? t('all_properties') : t('no_roles')}</span>
                            : m.roles.map(r => (
                                <span
                                  key={`${r.propertyName}-${r.role}`}
                                  className="block"
                                >
                                  {`${r.propertyName}: ${roleName(`role_${r.role as PropertyRole}`)}`}
                                </span>
                              ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
      </section>

      <section aria-labelledby="org-audit">
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <h2 id="org-audit" className="text-sm font-medium">{t('recent_audit')}</h2>
          <Link
            href={`/admin/audit?org=${org.id}`}
            className={cn(adminLink, `text-sm`)}
          >
            {t('all_audit')}
          </Link>
        </div>
        <AuditTable rows={org.audit} empty={t('no_audit')} />
      </section>
    </>
  );
}
