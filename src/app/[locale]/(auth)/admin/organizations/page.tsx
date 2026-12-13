import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { OrgList } from '@/features/platform/components/OrgList';
import { parseOrgFilters } from '@/features/platform/tenantModel';
import { listOrganizations } from '@/features/platform/tenantQueries';
import { requirePlatform } from '@/server/platform';

type Props = { params: Promise<{ locale: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { locale } = await props.params;
  return { title: (await getTranslations({ locale, namespace: 'AdminOrgs' }))('title') };
}

/** Every hotel group on the platform (ARCHITECTURE §8.4). Support and superadmin read it. */
export default async function OrganizationsPage(props: Props) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const ctx = await requirePlatform('platform.tenant.read');
  const filters = parseOrgFilters(await props.searchParams);
  return <OrgList page={await listOrganizations(ctx, filters)} filters={filters} />;
}
