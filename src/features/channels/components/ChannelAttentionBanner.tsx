import { useTranslations } from 'next-intl';
import { buttonVariants } from '@/components/ui/buttonVariants';
import { Link } from '@/libs/I18nNavigation';

/** On the front desk while OTA bookings wait for staff (Unit 9.4): how many, and the way to them. */
export function ChannelAttentionBanner(props: { propertySlug: string; count: number }) {
  const t = useTranslations('ChannelBookings');
  return (
    <div
      role="status"
      className="
        mb-6 flex flex-wrap items-center gap-x-6 gap-y-3 rounded-md border
        border-destructive/40 bg-card px-5 py-4
      "
    >
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-medium text-destructive">{t('banner_title', { count: props.count })}</p>
        <p className="text-muted-foreground">{t('banner_body')}</p>
      </div>
      <Link className={buttonVariants({ size: 'sm', variant: 'outline' })} href={`/dashboard/${props.propertySlug}/channel-bookings`}>{t('banner_button')}</Link>
    </div>
  );
}
