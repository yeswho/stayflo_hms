import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { CTA } from '@/templates/CTA';
import { FAQ } from '@/templates/FAQ';
import { Features } from '@/templates/Features';
import { Footer } from '@/templates/Footer';
import { Hero } from '@/templates/Hero';
import { Integrity } from '@/templates/Integrity';
import { Navbar } from '@/templates/Navbar';
import { Nepal } from '@/templates/Nepal';

type IndexProps = {
  params: Promise<{ locale: string }>;
};

// Today's date (in Bikram Sambat and AD) is part of the page, so it is rebuilt hourly rather than frozen at build
export const revalidate = 3600;

export async function generateMetadata(props: IndexProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({
    locale,
    namespace: 'Index',
  });

  return {
    title: t('meta_title'),
    description: t('meta_description'),
  };
}

export default async function Index(props: IndexProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);

  // Kathmandu's calendar day: a display date only, never a posting date (postings use the business date)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(new Date());

  return (
    <>
      <Navbar />
      <main id="main">
        <Hero today={today} />
        <Features today={today} />
        <Nepal today={today} />
        <Integrity />
        <FAQ />
        <CTA />
      </main>
      <Footer />
    </>
  );
};
