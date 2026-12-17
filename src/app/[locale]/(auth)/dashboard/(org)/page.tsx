import { getTranslations, setRequestLocale } from 'next-intl/server';
import { cookies } from 'next/headers';
import { Can } from '@/components/Can';
import { PageHeader } from '@/components/PageHeader';
import { buttonVariants } from '@/components/ui/buttonVariants';
import { PageMessage } from '@/features/dashboard/PageMessage';
import { getAccessibleProperties } from '@/features/tenancy/queries';
import { Link, redirect } from '@/libs/I18nNavigation';
import { decodeLastProperty, LAST_PROPERTY_COOKIE } from '@/libs/PropertyRouting';
import { ORG_ROLE } from '@/server/rbac';
import { requireOrgContext } from '@/server/tenant';

/**
 * /dashboard opens the property the user last worked in (cookie set by proxy.ts), or their only
 * property. Otherwise it lists the properties to choose from (PRD FR-1.4, ADR-022).
 */
export default async function DashboardIndexPage(props: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({
    locale,
    namespace: 'DashboardIndexPage',
  });
  const ctx = await requireOrgContext();
  const properties = await getAccessibleProperties(ctx);

  // The cookie is only a hint: the slug must be one of this session's accessible properties.
  const remembered = decodeLastProperty((await cookies()).get(LAST_PROPERTY_COOKIE)?.value, ctx.orgId);
  const target = properties.find(p => p.slug === remembered) ?? (properties.length === 1 ? properties[0] : undefined);
  if (target) {
    redirect({ href: `/dashboard/${target.slug}`, locale });
  }

  const { orgRole, impersonatorUserId, grants } = ctx;
  const isAdmin = orgRole === ORG_ROLE.ADMIN;
  // A new group starts in the setup wizard (Unit 7.2)
  if (isAdmin && properties.length === 0) {
    redirect({ href: '/dashboard/setup', locale });
  }

  return (
    <>
      <PageHeader
        title={t('title_bar')}
        description={t('title_bar_description')}
      />

      {properties.length > 0
        ? (
            <ul className="
              grid gap-4
              sm:grid-cols-2
              lg:grid-cols-3
            "
            >
              {properties.map(p => (
                <li key={p.id}>
                  <Link
                    href={`/dashboard/${p.slug}`}
                    className="
                      block rounded-md border bg-card p-5 font-medium
                      transition-colors
                      hover:bg-accent
                    "
                  >
                    {p.name}
                    <div className="text-xs font-normal text-muted-foreground">{t('open_property')}</div>
                  </Link>
                </li>
              ))}
            </ul>
          )
        : (
            <PageMessage
              icon={(
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 24 24"
                  fill="none"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M0 0h24v24H0z" stroke="none" />
                  <path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-4h6v4M9 9h.01M15 9h.01M9 13h.01M15 13h.01" />
                </svg>
              )}
              title={isAdmin ? t('no_properties_admin_title') : t('no_properties_member_title')}
              description={isAdmin ? t('no_properties_admin_description') : t('no_properties_member_description')}
              button={(
                <div className="mt-6 flex flex-wrap justify-center gap-3">
                  {isAdmin && (
                    <Link className={buttonVariants({ size: 'lg' })} href="/dashboard/setup">
                      {t('create_property_button')}
                    </Link>
                  )}
                  <Can access={{ orgRole, impersonatorUserId, grants }} permission="staff.manage">
                    <Link className={buttonVariants({ size: 'lg', variant: 'outline' })} href="/dashboard/staff">
                      {t('manage_staff_button')}
                    </Link>
                  </Can>
                </div>
              )}
            />
          )}
    </>
  );
};
