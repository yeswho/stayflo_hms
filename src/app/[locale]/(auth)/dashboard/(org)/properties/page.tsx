import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { DualDate } from '@/components/DualDate';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { Badge } from '@/components/ui/badge';
import { createProperty, setPropertyActive } from '@/features/tenancy/actions';
import { CreatePropertyForm } from '@/features/tenancy/components/CreatePropertyForm';
import { PropertyActiveToggle } from '@/features/tenancy/components/PropertyActiveToggle';
import { getAccessibleProperties, getAllProperties } from '@/features/tenancy/queries';
import { Link } from '@/libs/I18nNavigation';
import { ORG_ROLE } from '@/server/rbac';
import { requireOrgContext } from '@/server/tenant';

type PropertiesPageProps = {
  params: Promise<{ locale: string }>;
};

export async function generateMetadata(props: PropertiesPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'PropertiesPage' });

  return { title: t('title_bar') };
}

export default async function PropertiesPage(props: PropertiesPageProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'PropertiesPage' });
  const ctx = await requireOrgContext();
  // Creating and deactivating is for org admins (PRD FR-1.2); the actions check again
  const isAdmin = ctx.orgRole === ORG_ROLE.ADMIN;

  const rows = isAdmin
    ? await getAllProperties(ctx)
    : (await getAccessibleProperties(ctx)).map(p => ({ ...p, timezone: null, currency: null, businessDate: null, fiscalCalendar: 'nepal' as const, isActive: true }));

  return (
    <>
      <PageHeader help={<PageGuide page="properties" />} title={t('title_bar')} description={t('title_bar_description')} />

      <div className="mb-8 rounded-md border bg-card p-5">
        {rows.length === 0
          ? <p className="text-sm text-muted-foreground">{isAdmin ? t('empty_admin') : t('empty_member')}</p>
          : (
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b">
                    <th scope="col" className="py-2 pr-4 font-semibold">{t('column_name')}</th>
                    {isAdmin && (
                      <th
                        scope="col"
                        className="py-2 pr-4 font-semibold"
                      >
                        {t('column_business_date')}
                      </th>
                    )}
                    {isAdmin && (
                      <th
                        scope="col"
                        className="py-2 pr-4 font-semibold"
                      >
                        {t('column_status')}
                      </th>
                    )}
                    {isAdmin && (
                      <th scope="col" className="py-2 font-semibold">
                        <span className="sr-only">
                          {t('column_actions')}
                        </span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {rows.map(row => (
                    <tr
                      key={row.id}
                      className="
                        border-b
                        last:border-0
                      "
                    >
                      <td className="py-3 pr-4">
                        {row.isActive
                          ? (
                              <Link
                                className="
                                  font-medium underline-offset-4
                                  hover:underline
                                "
                                href={`/dashboard/${row.slug}`}
                              >
                                {row.name}
                              </Link>
                            )
                          : <span className="font-medium text-muted-foreground">{row.name}</span>}
                        <div className="text-xs text-muted-foreground">{`/${row.slug}`}</div>
                      </td>
                      {isAdmin && <td className="py-3 pr-4">{row.businessDate && <DualDate date={row.businessDate} calendar={row.fiscalCalendar} />}</td>}
                      {isAdmin && (
                        <td className="py-3 pr-4">
                          <Badge variant={row.isActive ? 'secondary' : 'outline'}>{row.isActive ? t('status_active') : t('status_inactive')}</Badge>
                        </td>
                      )}
                      {isAdmin && (
                        <td className="py-3 text-right">
                          <PropertyActiveToggle propertyId={row.id} propertyName={row.name} isActive={row.isActive} setPropertyActive={setPropertyActive} />
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
      </div>

      {isAdmin && (
        <section>
          <h2 className="mb-3 text-lg font-semibold">{t('create_title')}</h2>
          <CreatePropertyForm createProperty={createProperty} then="setup" />
        </section>
      )}
    </>
  );
}
