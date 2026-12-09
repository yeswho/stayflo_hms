import { getTranslations, setRequestLocale } from 'next-intl/server';
import { DualDate } from '@/components/DualDate';
import { TitleBar } from '@/features/dashboard/TitleBar';
import { requireTenantPage } from '@/server/tenant';

export default async function PropertyOverviewPage(props: {
  params: Promise<{ locale: string; propertySlug: string }>;
}) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'PropertyOverviewPage' });
  const tStaff = await getTranslations({ locale, namespace: 'StaffPage' });
  const ctx = await requireTenantPage(propertySlug);

  const facts = [
    { label: t('business_date'), value: <DualDate date={ctx.businessDate} calendar={ctx.fiscalCalendar} /> },
    { label: t('timezone'), value: ctx.timezone },
    { label: t('currency'), value: ctx.currency },
    { label: t('your_role'), value: ctx.role ? tStaff(`role_${ctx.role}`) : t('role_org_admin') },
  ];

  return (
    <>
      <TitleBar title={ctx.propertyName} description={t('description')} />
      <dl className="
        grid gap-4 rounded-md border bg-card p-5
        sm:grid-cols-4
      "
      >
        {facts.map(fact => (
          <div key={fact.label}>
            <dt className="text-xs text-muted-foreground">{fact.label}</dt>
            <dd className="font-medium">{fact.value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}
