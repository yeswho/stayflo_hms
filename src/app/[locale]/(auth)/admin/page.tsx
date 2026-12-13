import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { actionCatalog } from '@/features/platform/actionCatalog';
import { adminOverview } from '@/features/platform/adminQueries';
import { ActionCatalog } from '@/features/platform/components/ActionCatalog';
import { AdminOverview } from '@/features/platform/components/AdminOverview';
import { requirePlatform } from '@/server/platform';

type AdminPageProps = { params: Promise<{ locale: string }> };

export async function generateMetadata(props: AdminPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'AdminOverview' });
  return { title: t('title') };
}

/**
 * /admin: platform health and what needs a superadmin (FR-17), then every server action the app exposes, for
 * debugging. Every platform role may read it.
 */
export default async function AdminPage(props: AdminPageProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const ctx = await requirePlatform('platform.settings.read');
  return (
    <>
      <AdminOverview overview={await adminOverview(ctx)} />
      <ActionCatalog entries={actionCatalog()} />
    </>
  );
}
