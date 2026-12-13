import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { UserList } from '@/features/platform/components/Users';
import { parseUserFilters } from '@/features/platform/tenantModel';
import { searchUsers } from '@/features/platform/tenantQueries';
import { requirePlatform } from '@/server/platform';

type Props = { params: Promise<{ locale: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { locale } = await props.params;
  return { title: (await getTranslations({ locale, namespace: 'AdminUsers' }))('title') };
}

/** Everyone in any hotel group, searchable across the platform. */
export default async function UsersPage(props: Props) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const ctx = await requirePlatform('platform.tenant.read');
  const filters = parseUserFilters(await props.searchParams);
  return <UserList page={await searchUsers(ctx, filters)} filters={filters} />;
}
