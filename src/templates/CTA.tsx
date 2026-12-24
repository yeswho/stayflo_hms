import { ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { buttonVariants } from '@/components/ui/buttonVariants';
import { Link } from '@/libs/I18nNavigation';
import { AppConfig } from '@/utils/AppConfig';
import { Wrap } from './Wrap';

/** The close: start a group, or write to StayFlo first (the page's contact, FR-19.1). */
export const CTA = () => {
  const t = useTranslations('CTA');

  return (
    <section id="contact" className="scroll-mt-14">
      <Wrap className="
        py-24
        sm:py-32
      "
      >
        <h2 className="
          max-w-3xl text-4xl leading-[1.08] font-semibold tracking-[-0.03em]
          text-balance
          sm:text-5xl
          [&:lang(ne)]:leading-[1.3] [&:lang(ne)]:tracking-normal
        "
        >
          {t('title')}
        </h2>
        <p className="mt-5 max-w-xl text-lg text-pretty text-muted-foreground">{t('description')}</p>
        <Link
          href="/sign-up"
          className={buttonVariants({ size: 'lg', className: `
            mt-8
            max-sm:w-full
          ` })}
        >
          {t('button_text')}
          <ArrowRight aria-hidden="true" />
        </Link>
        <div className="mt-14 max-w-xl border-t pt-6">
          <h3 className="font-medium">{t('contact_title')}</h3>
          <p className="mt-2 text-pretty text-muted-foreground">{t('contact_description')}</p>
          <a
            href={`mailto:${AppConfig.email.support}?subject=${encodeURIComponent(t('contact_subject'))}`}
            className="
              mt-3 inline-flex min-h-11 items-center rounded-sm font-medium
              underline underline-offset-4 outline-none
              hover:decoration-2
              focus-visible:ring-2 focus-visible:ring-ring
            "
          >
            {AppConfig.email.support}
          </a>
        </div>
      </Wrap>
    </section>
  );
};
