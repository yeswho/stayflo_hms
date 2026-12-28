import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { getPublicPlans, TRIAL } from '@/features/platform/billingQueries';
import { routing } from '@/libs/I18nRouting';
import { CTA } from '@/templates/CTA';
import { FAQ } from '@/templates/FAQ';
import { Features } from '@/templates/Features';
import { Footer } from '@/templates/Footer';
import { Hero } from '@/templates/Hero';
import { Integrity } from '@/templates/Integrity';
import { Markets } from '@/templates/Markets';
import { Navbar } from '@/templates/Navbar';

import { Pricing } from '@/templates/Pricing';
import { AppConfig } from '@/utils/AppConfig';
import { getBaseUrl, getI18nPath } from '@/utils/Helpers';
import { toDecimalString } from '@/utils/money';

type IndexProps = {
  params: Promise<{ locale: string }>;
};

// Today's date (in Bikram Sambat and AD) and the plan prices are part of the page, so it is rebuilt hourly
// rather than frozen at build
export const revalidate = 3600;

export async function generateMetadata(props: IndexProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({
    locale,
    namespace: 'Index',
  });

  const languages = Object.fromEntries(routing.locales.map(l => [l, getI18nPath('/', l)]));
  return {
    title: t('meta_title'),
    description: t('meta_description'),
    alternates: { canonical: getI18nPath('/', locale), languages: { ...languages, 'x-default': '/' } },
    openGraph: {
      type: 'website',
      siteName: AppConfig.name,
      title: t('meta_title'),
      description: t('meta_description'),
      url: getI18nPath('/', locale),
      locale: locale === 'ne' ? 'ne_NP' : 'en_US',
    },
    twitter: { card: 'summary_large_image', title: t('meta_title'), description: t('meta_description') },
  };
}

export default async function Index(props: IndexProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);

  // The sample tape chart's date: today in UTC, as the page serves every country. A display date only,
  // never a posting date (postings use the business date)
  const today = new Date().toISOString().slice(0, 10);
  const plans = await getPublicPlans();
  const t = await getTranslations({ locale, namespace: 'Index' });
  // What search engines read as the product and its prices (schema.org), from the same plan rows
  const structured = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    'name': AppConfig.name,
    'applicationCategory': 'BusinessApplication',
    'operatingSystem': 'Web',
    'description': t('meta_description'),
    'url': `${getBaseUrl()}${getI18nPath('/', locale)}`,
    'inLanguage': locale,
    'offers': plans.map(p => ({
      '@type': 'Offer',
      'name': p.name,
      'price': toDecimalString(BigInt(p.priceMinor), p.currency),
      'priceCurrency': p.currency,
    })),
  };

  return (
    <>
      <script
        type="application/ld+json"
        // JSON in a script element: `<` escaped so no value can close it
        // eslint-disable-next-line react/dom-no-dangerously-set-innerhtml
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structured).replace(/</g, '\\u003c') }}
      />
      <Navbar />
      <main id="main">
        <Hero today={today} />
        <Features today={today} />
        <Markets />
        <Integrity />
        <Pricing plans={plans} trial={TRIAL} />
        <FAQ />
        <CTA />
      </main>
      <Footer />
    </>
  );
};
