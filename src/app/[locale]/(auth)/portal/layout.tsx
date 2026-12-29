import { getTranslations, setRequestLocale } from 'next-intl/server';
import { PortalHeader } from '@/features/partners/components/PortalHeader';

/** The partner portal (Unit 12.2, ADR-038): signed in with Clerk, outside any hotel group's organization. */
export default async function PortalLayout(props: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations('PropertyLayout');

  return (
    <div className="min-h-svh bg-background">
      <a
        href="#main"
        className="
          sr-only rounded-md bg-primary px-3 py-1.5 text-sm
          text-primary-foreground
          focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50
        "
      >
        {t('skip_to_content')}
      </a>
      <PortalHeader />
      <main
        id="main"
        className="
          mx-auto max-w-6xl px-3 py-6
          sm:px-4
        "
      >
        {props.children}
      </main>
    </div>
  );
}
