import type { Metadata } from 'next';
import type { ReportQueryData } from '@/features/reports/model';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { downloadExport, exportReport } from '@/features/reports/actions';
import { Reports } from '@/features/reports/components/Reports';
import { ReportQuery, reportsFor } from '@/features/reports/model';
import { getReports } from '@/features/reports/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';
import { addDays } from '@/utils/BusinessDate';

type ReportsPageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
  searchParams: Promise<{ report?: string; from?: string; to?: string }>;
};

export async function generateMetadata(props: ReportsPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Reports' });

  return { title: t('title_bar') };
}

/** Reports by business date with CSV/XLSX exports (FR-14.5, FR-12.3, Unit 4.11). Needs reports.read (PRD §3). */
export default async function ReportsPage(props: ReportsPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Reports' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'reports.read')) {
    notFound();
  }
  const params = await props.searchParams;
  // Default: the last seven closed days (the business date itself is still open)
  const lastClosed = addDays(ctx.businessDate, -1);
  const reports = reportsFor(ctx.country);
  const report = reports.find(name => name === params.report) ?? 'in_house';
  const fallback: ReportQueryData = { report, from: addDays(lastClosed, -6), to: lastClosed };
  const parsed = ReportQuery.safeParse({ report, from: params.from ?? fallback.from, to: params.to ?? fallback.to });
  // A range the page can explain; anything else (a malformed date) falls back to the default quietly
  const issue = parsed.success ? null : parsed.error.issues[0]?.message;
  const rangeError = issue === 'too_long' || issue === 'before_from' ? issue : null;

  return (
    <>
      <PageHeader help={<PageGuide page="reports" />} title={t('title_bar')} description={t('title_bar_description')} />
      <Reports
        data={await getReports(ctx, parsed.success ? parsed.data : fallback)}
        reports={reports}
        rangeError={rangeError}
        businessDate={ctx.businessDate}
        currency={ctx.currency}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        exportReport={exportReport}
        downloadExport={downloadExport}
      />
    </>
  );
}
