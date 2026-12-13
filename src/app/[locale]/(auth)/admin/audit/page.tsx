import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AuditLog } from '@/features/platform/components/AuditLog';
import { parseAuditFilters } from '@/features/platform/tenantModel';
import { auditPage, orgNames } from '@/features/platform/tenantQueries';
import { requirePlatform } from '@/server/platform';

type Props = { params: Promise<{ locale: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { locale } = await props.params;
  return { title: (await getTranslations({ locale, namespace: 'AdminAudit' }))('title') };
}

/** The platform audit log: every tenant's entries and the platform's own. */
export default async function AuditPage(props: Props) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const ctx = await requirePlatform('platform.audit.read');
  const filters = parseAuditFilters(await props.searchParams);
  const names = await orgNames(ctx, filters.org ? [filters.org] : []);
  return <AuditLog page={await auditPage(ctx, filters)} filters={filters} orgName={filters.org ? names.get(filters.org) ?? null : null} />;
}
