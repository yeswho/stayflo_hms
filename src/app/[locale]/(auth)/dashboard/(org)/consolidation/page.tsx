import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import * as z from 'zod';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { GroupReport } from '@/features/consolidation/components/GroupReport';
import { getConsolidation } from '@/features/consolidation/queries';
import { can } from '@/server/rbac';
import { requireOrgContext } from '@/server/tenant';

type GroupReportPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ from?: string; to?: string }>;
};

export async function generateMetadata(props: GroupReportPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'GroupReport' });

  return { title: t('title_bar') };
}

const date = z.iso.date();

/** Consolidated group reports (Unit 11.4, FR-23.4). Needs group.reports.read (the org admin's). */
export default async function GroupReportPage(props: GroupReportPageProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'GroupReport' });
  const ctx = await requireOrgContext();
  if (!can(ctx, 'group.reports.read')) {
    notFound();
  }
  const query = await props.searchParams;
  const from = date.safeParse(query.from).success ? query.from : undefined;
  const to = date.safeParse(query.to).success ? query.to : undefined;
  const both = from && to;
  const report = await getConsolidation(ctx, both ? { from, to } : {});

  return (
    <>
      <PageHeader help={<PageGuide page="groupReports" />} title={t('title_bar')} description={t('title_bar_description', { currency: report.reportingCurrency })} />
      <GroupReport report={report} canManageRates={can(ctx, 'group.fx.manage')} rangeError={both && from > to ? 'order' : null} />
    </>
  );
}
