import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { UserDetail } from '@/features/platform/components/Users';
import { userDetail } from '@/features/platform/tenantQueries';
import { requirePlatform } from '@/server/platform';

type Props = { params: Promise<{ locale: string; userId: string }> };

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { locale } = await props.params;
  return { title: (await getTranslations({ locale, namespace: 'AdminUsers' }))('title') };
}

/** One person: their groups, property roles and latest audit entries. */
export default async function UserPage(props: Props) {
  const { locale, userId } = await props.params;
  setRequestLocale(locale);
  const ctx = await requirePlatform('platform.tenant.read');
  const user = await userDetail(ctx, decodeURIComponent(userId));
  if (!user) {
    notFound();
  }
  return <UserDetail user={user} />;
}
