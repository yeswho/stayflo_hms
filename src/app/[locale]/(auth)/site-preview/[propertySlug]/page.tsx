import type { Metadata } from 'next';
import type { SiteLanguage } from '@/features/website/content';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { getBranding } from '@/features/tenancy/queries';
import { SiteRenderer } from '@/features/website/components/SiteRenderer';
import { pick } from '@/features/website/content';
import { getSiteContent } from '@/features/website/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';
import { getI18nPath } from '@/utils/Helpers';

// The site preview (Unit 10.1): the draft, or the published copy, rendered by its template for an editor of the
// property, outside the staff app's chrome. Never indexed. The public pages (Unit 10.2) render the same
// SiteRenderer from the published copy.

type PreviewProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
  searchParams: Promise<{ view?: string }>;
};

const languageOf = (locale: string): SiteLanguage => (locale === 'ne' ? 'ne' : 'en');

async function load(props: PreviewProps) {
  const { locale, propertySlug } = await props.params;
  const { view } = await props.searchParams;
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'property.settings.manage')) {
    notFound();
  }
  const which = view === 'published' ? 'published' : 'draft';
  return { ctx, locale, which, site: await getSiteContent(ctx, which, languageOf(locale)) } as const;
}

export async function generateMetadata(props: PreviewProps): Promise<Metadata> {
  const { locale } = await props.params;
  const { site } = await load(props);
  const t = await getTranslations({ locale, namespace: 'WebsiteEditor' });
  const title = site ? (pick(site.content.seo.title, site.language) || site.property.name) : t('title');
  return { title: t('preview_tab', { title }), robots: { index: false, follow: false } };
}

export default async function SitePreviewPage(props: PreviewProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const { ctx, which, site } = await load(props);
  if (!site) {
    notFound();
  }
  const branding = await getBranding(ctx);
  const path = `/site-preview/${ctx.propertySlug}`;
  const query = which === 'published' ? '?view=published' : '';
  return (
    <SiteRenderer
      data={{
        ...site,
        brandColor: branding.primaryColor,
        photoBase: `${path}/photo`,
        languageHrefs: { en: `${getI18nPath(path, 'en')}${query}`, ne: `${getI18nPath(path, 'ne')}${query}` },
      }}
    />
  );
}
