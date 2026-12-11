import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';

type DashboardLayoutProps = {
  params: Promise<{ locale: string }>;
  children: React.ReactNode;
};

export async function generateMetadata(props: DashboardLayoutProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({
    locale,
    namespace: 'DashboardLayout',
  });

  return {
    title: t('meta_title'),
    description: t('meta_description'),
  };
}

/**
 * Everything under /dashboard. The chrome is drawn one level down, by the shared `Workspace` shell: in
 * `(org)/layout.tsx` for organization pages and `[propertySlug]/layout.tsx` inside a property.
 */
export default async function DashboardLayout(props: DashboardLayoutProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  return <div className="min-h-dvh">{props.children}</div>;
}

export const dynamic = 'force-dynamic';
