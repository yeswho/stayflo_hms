import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { createImport, requestImportUpload } from '@/features/imports/actions';
import { ImportsWorkspace } from '@/features/imports/components/ImportsWorkspace';
import { importTargets, listImports } from '@/features/imports/queries';
import { can } from '@/server/rbac';
import { requireOrgContext } from '@/server/tenant';

type ImportsPageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata(props: ImportsPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Imports' });
  return { title: t('title_bar') };
}

/** Data migration (FR-15.1, Unit 6.1): import.manage on any property, or an org admin. */
export default async function ImportsPage(props: ImportsPageProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const ctx = await requireOrgContext();
  if (!can(ctx, 'import.manage')) {
    notFound();
  }
  const [batches, { timezone, ...targets }] = await Promise.all([listImports(ctx), importTargets(ctx)]);

  return (
    <ImportsWorkspace
      batches={batches}
      targets={targets}
      timezone={timezone}
      requestUpload={requestImportUpload}
      create={createImport}
    />
  );
}
