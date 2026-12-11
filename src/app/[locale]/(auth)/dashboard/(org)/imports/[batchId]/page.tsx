import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import * as z from 'zod';
import { commitImportBatch, discardImport, importProblemsFile, rollbackImportBatch, saveImportMapping, saveImportTemplate, validateImport } from '@/features/imports/actions';
import { ImportDetail } from '@/features/imports/components/ImportDetail';
import { REPORT_STATUSES } from '@/features/imports/model';
import { getImport, importReport, importTargets, REPORT_FILTERS } from '@/features/imports/queries';
import { can } from '@/server/rbac';
import { requireOrgContext } from '@/server/tenant';

type ImportPageProps = {
  params: Promise<{ locale: string; batchId: string }>;
  searchParams: Promise<{ show?: string; page?: string }>;
};

export async function generateMetadata(props: ImportPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Imports' });
  return { title: t('title_bar') };
}

/** One import batch (Units 6.1–6.4); a checked one lists its rows by `?show=` and `?page=`. Another org's batch, or one outside the user's properties, is a 404. */
export default async function ImportPage(props: ImportPageProps) {
  const { locale, batchId } = await props.params;
  setRequestLocale(locale);
  const ctx = await requireOrgContext();
  if (!can(ctx, 'import.manage') || !z.uuid().safeParse(batchId).success) {
    notFound();
  }
  const [detail, { timezone }] = await Promise.all([getImport(ctx, batchId), importTargets(ctx)]);
  if (!detail) {
    notFound();
  }

  const query = await props.searchParams;
  const filter = REPORT_FILTERS.find(item => item === query.show) ?? 'all';
  const page = Number.parseInt(query.page ?? '1', 10);
  const report = (REPORT_STATUSES as readonly string[]).includes(detail.batch.status) ? await importReport(ctx, batchId, filter, Number.isFinite(page) ? page : 1) : null;

  return (
    <ImportDetail
      detail={detail}
      report={report}
      timezone={timezone}
      discard={discardImport}
      saveMapping={saveImportMapping}
      saveTemplate={saveImportTemplate}
      validate={validateImport}
      commit={commitImportBatch}
      rollback={rollbackImportBatch}
      problemsFile={importProblemsFile}
    />
  );
}
