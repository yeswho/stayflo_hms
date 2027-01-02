import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { finishTask, reportIssue, startTask } from '@/features/housekeeping/actions';
import { MyTasks } from '@/features/housekeeping/components/MyTasks';
import { getMyTasks } from '@/features/housekeeping/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type MyTasksPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: MyTasksPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'MyTasks' });

  return { title: t('title_bar') };
}

/**
 * The attendant's tasks for the business date (Unit 3.2, FR-9.3), mobile first. Anyone who can work
 * tasks (hk.update_status) sees the ones assigned to them; for attendants it is their whole view.
 */
export default async function MyTasksPage(props: MyTasksPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'MyTasks' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'hk.read') || !can(ctx, 'hk.update_status')) {
    notFound();
  }

  return (
    <>
      <PageHeader help={<PageGuide page="myTasks" />} title={t('title_bar')} description={t('title_bar_description')} />
      <MyTasks
        tasks={await getMyTasks(ctx)}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        actions={{ start: startTask, finish: finishTask, reportIssue }}
      />
    </>
  );
}
