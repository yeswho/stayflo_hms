import { ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { buttonVariants } from '@/components/ui/buttonVariants';
import { Link } from '@/libs/I18nNavigation';
import { TapeChartPreview } from './TapeChartPreview';
import { Wrap } from './Wrap';

/** What StayFlo is and who it is for, then the product itself: the tape chart around today's date. */
export const Hero = (props: { today: string }) => {
  const t = useTranslations('Hero');

  return (
    <section className="overflow-hidden border-b">
      <Wrap className="
        py-16
        sm:pt-24 sm:pb-20
      "
      >
        <div className="max-w-3xl">
          <h1 className="
            arrive text-4xl leading-[1.05] font-semibold tracking-[-0.035em]
            text-balance
            sm:text-6xl
            [&:lang(ne)]:leading-tight [&:lang(ne)]:tracking-normal
          "
          >
            {t('title')}
          </h1>
          <p className="
            mt-6 max-w-2xl arrive text-lg text-pretty text-muted-foreground
            [--arrive-delay:80ms]
            sm:text-xl/8
          "
          >
            {t('description')}
          </p>
          <div className="
            mt-8 flex arrive flex-wrap gap-3 [--arrive-delay:160ms]
            max-sm:[&>a]:w-full
          "
          >
            <Link href="/sign-up" className={buttonVariants({ size: 'lg' })}>
              {t('primary_button')}
              <ArrowRight aria-hidden="true" />
            </Link>
            <Link href="/sign-in" className={buttonVariants({ variant: 'outline', size: 'lg' })}>
              {t('secondary_button')}
            </Link>
          </div>
        </div>
        <div className="
          mt-14 arrive [--arrive-delay:260ms]
          sm:mt-16
        "
        >
          <TapeChartPreview today={props.today} />
        </div>
      </Wrap>
    </section>
  );
};
