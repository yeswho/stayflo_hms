import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AdminHeader } from '@/features/platform/components/AdminHeader';
import { requirePlatform } from '@/server/platform';

type AdminLayoutProps = { children: React.ReactNode; params: Promise<{ locale: string }> };

export async function generateMetadata(props: AdminLayoutProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'AdminLayout' });
  return { title: t('meta_title'), robots: { index: false, follow: false } };
}

/**
 * StayFlo staff only (ADR-020): outside the tenant guard, gated by Clerk `publicMetadata.platformRole`. Anyone
 * else gets a 404, so the area doesn't reveal itself. Pages check their own permission again.
 */
export default async function AdminLayout(props: AdminLayoutProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const ctx = await requirePlatform();
  return (
    <div className="min-h-dvh">
      <AdminHeader role={ctx.platformRole} />
      <main className="
        mx-auto w-full max-w-[1440px] px-3 py-6
        sm:px-6
      "
      >
        {props.children}
      </main>
    </div>
  );
}

export const dynamic = 'force-dynamic';
