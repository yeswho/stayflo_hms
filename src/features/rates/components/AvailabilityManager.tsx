'use client';

import type { AvailabilityQuery } from './AvailabilityPanel';
import type { AvailabilityResult } from './types';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { CalendarDays } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { EmptyState } from '@/components/EmptyState';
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
      empty={<NothingToQuote base={base} />}
      unpriced={<UnpricedNotice base={base} />}
    />
  );
}

/** No plan has a price for the searched nights: point at the rate grid, where prices are set. */
export function UnpricedNotice(props: { base: string }) {
  const t = useTranslations('AvailabilityPage');
  return (
    <div role="note" className="rounded-md border bg-card px-4 py-3 text-sm">
      <p className="font-medium">{t('unpriced_title')}</p>
      <p className="mt-0.5 text-muted-foreground">
        {t.rich('unpriced_body', {
          grid: chunks => (
            <Link
              className="text-foreground underline underline-offset-4"
              href={`${props.base}/rates`}
            >
              {chunks}
            </Link>
          ),
        })}
      </p>
    </div>
  );
}

/** Nothing to quote: no room types, rooms or active plans yet. */
export function NothingToQuote(props: { base: string }) {
  const t = useTranslations('AvailabilityPage');
  return (
    <EmptyState
      icon={CalendarDays}
      title={t('empty_title')}
      description={t.rich('empty_body', {
        rooms: chunks => <Link className="underline underline-offset-4" href={`${props.base}/settings/rooms`}>{chunks}</Link>,
        plans: chunks => <Link className="underline underline-offset-4" href={`${props.base}/rates/plans`}>{chunks}</Link>,
      })}
    />
  );
}
