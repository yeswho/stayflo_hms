import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import * as z from 'zod';
import { discardImport, saveImportMapping, saveImportTemplate } from '@/features/imports/actions';
import { ImportDetail } from '@/features/imports/components/ImportDetail';
import { getImport, importTargets } from '@/features/imports/queries';
import { can } from '@/server/rbac';
import { requireOrgContext } from '@/server/tenant';

type ImportPageProps = { params: Promise<{ locale: string; batchId: string }> };

export async function generateMetadata(props: ImportPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Imports' });
  return { title: t('title_bar') };
}

/** One import batch (Units 6.1–6.2). Another org's batch, or one outside the user's properties, is a 404. */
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

  return <ImportDetail detail={detail} timezone={timezone} discard={discardImport} saveMapping={saveImportMapping} saveTemplate={saveImportTemplate} />;
}
