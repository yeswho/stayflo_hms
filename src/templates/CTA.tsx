import { ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { buttonVariants } from '@/components/ui/buttonVariants';
import { Link } from '@/libs/I18nNavigation';
import { Wrap } from './Wrap';

export const CTA = () => {
  const t = useTranslations('CTA');

  return (
    <section>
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
      </Wrap>
    </section>
  );
};
