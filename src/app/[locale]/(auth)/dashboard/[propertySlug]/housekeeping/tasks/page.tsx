import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { assignTasks, autoSplitTasks, generateTasks, skipTask } from '@/features/housekeeping/actions';
import { TaskManager } from '@/features/housekeeping/components/TaskManager';
import { getHousekeepers, getTaskList } from '@/features/housekeeping/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type TasksPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: TasksPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'HkTasks' });

  return { title: t('title_bar') };
}

/** Generating, splitting and assigning the day's housekeeping tasks (Unit 3.2, FR-9.2). Needs hk.assign. */
export default async function TasksPage(props: TasksPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'HkTasks' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'hk.assign')) {
    notFound();
  }
  const [tasks, housekeepers] = [await getTaskList(ctx), await getHousekeepers(ctx)];

  return (
    <>
      <PageHeader help={<PageGuide page="hkTasks" />} title={t('title_bar')} description={t('title_bar_description')} />
      <TaskManager
        tasks={tasks}
        housekeepers={housekeepers}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        businessDate={ctx.businessDate}
        actions={{ generate: generateTasks, assign: assignTasks, autoSplit: autoSplitTasks, skip: skipTask }}
      />
    </>
  );
}
