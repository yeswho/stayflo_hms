'use client';

import { useLocale, useTranslations } from 'next-intl';
import { buttonVariants } from '@/components/ui/buttonVariants';
import { Link } from '@/libs/I18nNavigation';
import { formatInstant } from '@/utils/nepali-date';

type Failing = { connectionId: string; provider: string; lastError: string | null; since: string };

/**
 * On the front desk (Units 9.4–9.5): OTA bookings waiting for staff, and for general managers a channel
 * failing for over 15 minutes and how long the oldest booking has waited past 30. Each line leads to
 * where it is fixed.
 */
export function ChannelAttentionBanner(props: {
  propertySlug: string;
  timezone: string;
  /** OTA bookings waiting for staff. */
  count: number;
  /** Channel alerts past their thresholds, for those who manage channels; null for everyone else. */
  alerts: { failing: Failing[]; oldestWaiting: string | null } | null;
}) {
  const t = useTranslations('ChannelBookings');
  const tChannels = useTranslations('Channels');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const when = (iso: string) => formatInstant(iso, locale, props.timezone);
  const failing = props.alerts?.failing ?? [];
  if (props.count === 0 && failing.length === 0) {
    return null;
  }
  const provider = (name: string) => (name === 'channex' || name === 'fake' ? tChannels(`provider_${name}`) : name);

  return (
    <div
      role="status"
      className="mb-6 divide-y rounded-md border border-destructive/40 bg-card"
    >
      {failing.map(f => (
        <div
          key={f.connectionId}
          className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4"
        >
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-medium text-destructive">
              {t.rich('alert_failing', { provider: provider(f.provider), date: when(f.since), n: chunks => (
                <span className="num">
                  {chunks}
                </span>
              ) })}
            </p>
            <p className="text-muted-foreground">{t('alert_failing_body')}</p>
          </div>
          <Link className={buttonVariants({ size: 'sm', variant: 'outline' })} href={`/dashboard/${props.propertySlug}/settings/channels`}>{t('alert_failing_button')}</Link>
        </div>
      ))}
      {props.count > 0 && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4">
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-medium text-destructive">{t('banner_title', { count: props.count })}</p>
            <p className="text-muted-foreground">
              {t('banner_body')}
              {props.alerts?.oldestWaiting && (
                <>
                  {' '}
                  {t.rich('alert_waiting', { date: when(props.alerts.oldestWaiting), n: chunks => (
                    <span className="num">
                      {chunks}
                    </span>
                  ) })}
                </>
              )}
            </p>
          </div>
          <Link className={buttonVariants({ size: 'sm', variant: 'outline' })} href={`/dashboard/${props.propertySlug}/channel-bookings`}>{t('banner_button')}</Link>
        </div>
      )}
    </div>
  );
}
