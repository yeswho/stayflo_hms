import type { SetupStep } from '../model';
import { useTranslations } from 'next-intl';
import { buttonVariants } from '@/components/ui/buttonVariants';
import { Link } from '@/libs/I18nNavigation';

/** On the property home while its setup is unfinished (Unit 7.2): what comes next, and the way back in. */
export function SetupBanner(props: { propertySlug: string; next: SetupStep }) {
  const t = useTranslations('SetupPage');
  return (
    <div
      className="
        mb-6 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-md border
        bg-card px-5 py-4
      "
    >
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium">{t('banner_title')}</p>
        <p className="text-muted-foreground">{t('banner_next', { step: t(`step_${props.next}`) })}</p>
      </div>
      <Link className={buttonVariants({ size: 'sm' })} href={`/dashboard/setup?property=${props.propertySlug}`}>{t('banner_button')}</Link>
    </div>
  );
}
