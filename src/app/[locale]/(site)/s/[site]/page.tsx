import type { Metadata } from 'next';
import type { SiteParams } from './site';
import { setRequestLocale } from 'next-intl/server';
import { SiteRenderer } from '@/features/website/components/SiteRenderer';
import { homeJsonLd, jsonLdScript } from '@/features/website/seo';
import { loadPublicSite, siteMetadata } from './site';

// A hotel's website, home page (Unit 10.2): the published copy in its template, with the hotel's JSON-LD.

export async function generateMetadata(props: SiteParams): Promise<Metadata> {
  return siteMetadata(await loadPublicSite(props, '/'), '/');
}

export default async function SiteHomePage(props: SiteParams) {
  const loaded = await loadPublicSite(props, '/');
  setRequestLocale(loaded.locale);
  return (
    <>
      <script
        type="application/ld+json"
        // JSON in a script element: `<` escaped (jsonLdScript) so no hotel text can close it
        // eslint-disable-next-line react/dom-no-dangerously-set-innerhtml
        dangerouslySetInnerHTML={{ __html: jsonLdScript(homeJsonLd(loaded.site, loaded.origin)) }}
      />
      <SiteRenderer data={loaded.site} />
    </>
  );
}
