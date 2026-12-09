'use client';

import type { AvailabilityQuery } from './AvailabilityPanel';
import type { AvailabilityResult } from './types';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { useTranslations } from 'next-intl';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { AvailabilityPanel } from './AvailabilityPanel';

/** The availability page: the search lives in the URL (`?arrival=&departure=&adults=&children=`). */
export function AvailabilityManager(props: {
  propertySlug: string;
  query: AvailabilityQuery;
  result: AvailabilityResult | null;
  businessDate: string;
  horizonEnd: string;
  calendar: FiscalCalendar;
}) {
  const t = useTranslations('AvailabilityPage');
  const router = useRouter();
  const base = `/dashboard/${props.propertySlug}`;

  return (
    <AvailabilityPanel
      // A new URL search resets the form to it
      key={Object.values(props.query).join('|')}
      query={props.query}
      result={props.result}
      businessDate={props.businessDate}
      horizonEnd={props.horizonEnd}
      calendar={props.calendar}
      onSearch={query => router.push({ pathname: `${base}/availability`, query })}
      empty={(
        <div className="
          rounded-md border border-dashed bg-card px-5 py-8 text-sm
        "
        >
          <p className="font-medium">{t('empty_title')}</p>
          <p className="mt-1 text-muted-foreground">
            {t.rich('empty_body', {
              rooms: chunks => <Link className="underline underline-offset-4" href={`${base}/settings/rooms`}>{chunks}</Link>,
              plans: chunks => <Link className="underline underline-offset-4" href={`${base}/rates/plans`}>{chunks}</Link>,
            })}
          </p>
        </div>
      )}
    />
  );
}
