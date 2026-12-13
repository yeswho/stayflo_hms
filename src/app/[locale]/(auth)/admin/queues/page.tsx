import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { dispatchOutboxNow, retryQueueJobs, runQueueScheduler } from '@/features/platform/actions';
import { QueueDashboard } from '@/features/platform/components/QueueDashboard';
import { inspect, inspectorOrgs, parseFilters, queueOverview } from '@/features/platform/queries';
import { platformCan, requirePlatform } from '@/server/platform';

type QueuesPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata(props: QueuesPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'AdminQueues' });
  return { title: t('title') };
}

/** Queue dashboard (FR-17.3): support reads it; superadmin also retries jobs and runs schedulers. */
export default async function QueuesPage(props: QueuesPageProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const ctx = await requirePlatform('platform.queue.read');
  const filters = parseFilters(await props.searchParams);
  const [overview, inspector, orgs] = await Promise.all([queueOverview(ctx), inspect(ctx, filters), inspectorOrgs(ctx)]);

  return (
    <QueueDashboard
      overview={overview}
      inspector={inspector}
      filters={filters}
      orgs={orgs}
      canManage={platformCan(ctx, 'platform.queue.manage')}
      actions={{ retry: retryQueueJobs, runScheduler: runQueueScheduler, dispatch: dispatchOutboxNow }}
    />
  );
}
