'use client';

import type { PropertyRef, RateGridActions, RateGridData } from './types';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { useLocale, useTranslations } from 'next-intl';
import { selectClass } from '@/components/form/fieldProps';
import { Button } from '@/components/ui/button';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { addDays } from '@/utils/BusinessDate';
import { cn } from '@/utils/Helpers';
import { adToBs, formatAd, formatBs, isAdInBsRange } from '@/utils/nepali-date';
import { RateGridWorkspace } from './RateGridWorkspace';

/** The rate grid with URL-driven plan, window and date navigation (`?plan=&from=&nights=`). */
export function RateGridManager(props: {
  property: PropertyRef;
  grid: RateGridData;
  businessDate: string;
  calendar: FiscalCalendar;
  /** The last first night a full window of this size can start on. */
  latestStart: string;
  actions?: RateGridActions;
}) {
  const t = useTranslations('RateGridPage');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const { grid } = props;
  const size = grid.nights.length;
  const last = grid.nights.at(-1)!;
  const base = `/dashboard/${props.property.propertySlug}`;
  const href = (change: { plan?: string; from?: string; nights?: number }) => ({
    pathname: `${base}/rates`,
    query: { plan: change.plan ?? grid.plan?.id ?? '', from: change.from ?? grid.from, nights: String(change.nights ?? size) },
  });
  const bs = (date: string) => (isAdInBsRange(date) ? formatBs(adToBs(date), { locale }) : null);
  const bsRange = props.calendar === 'nepal' && bs(grid.from) && bs(last) ? `${bs(grid.from)} – ${bs(last)}` : null;

  const navLink = (label: string, from: string, enabled: boolean) => (enabled
    ? <Button asChild size="sm" variant="outline"><Link href={href({ from })}>{label}</Link></Button>
    : <Button size="sm" variant="outline" disabled>{label}</Button>);
  const previous = addDays(grid.from, -size) < props.businessDate ? props.businessDate : addDays(grid.from, -size);
  const next = addDays(grid.from, size) > props.latestStart ? props.latestStart : addDays(grid.from, size);

  const planPicker = (
    <div>
      <label htmlFor="rg-plan" className="sr-only">{t('field_plan')}</label>
      <select
        id="rg-plan"
        className={cn(selectClass, 'h-8 w-auto min-w-40 num')}
        value={grid.plan?.id}
        onChange={event => router.push(href({ plan: event.target.value }))}
      >
        {grid.plans.map(plan => (
          <option key={plan.id} value={plan.id}>{plan.parentCode ? `${plan.code} · ${t('follows', { code: plan.parentCode })}` : `${plan.code} · ${plan.name}`}</option>
        ))}
      </select>
    </div>
  );

  const navigation = (
    <nav
      aria-label={t('navigation_label')}
      className="flex flex-wrap items-center gap-x-4 gap-y-2"
    >
      <div className="flex gap-2">
        {navLink(t('previous'), previous, grid.from > props.businessDate)}
        {navLink(t('today'), props.businessDate, grid.from !== props.businessDate)}
        {navLink(t('next'), next, grid.from < props.latestStart)}
      </div>
      <div role="group" aria-label={t('window_label')} className="flex">
        {[14, 30].map((nights, i) => (
          <Button
            key={nights}
            asChild
            size="sm"
            variant={nights === size ? 'default' : 'outline'}
            className={cn(i === 0 ? 'rounded-r-none' : '-ml-px rounded-l-none')}
          >
            <Link href={href({ nights })} aria-current={nights === size ? 'true' : undefined}>{t('window_nights', { count: nights })}</Link>
          </Button>
        ))}
      </div>
      <p className="text-sm">
        <span className="font-medium">{`${formatAd(grid.from, locale)} – ${formatAd(last, locale)}`}</span>
        {bsRange && <span className="ml-2 text-muted-foreground">{t('bs_range', { range: bsRange })}</span>}
      </p>
    </nav>
  );

  return (
    <RateGridWorkspace
      {...props}
      planPicker={planPicker}
      navigation={navigation}
      links={{
        ratePlans: <Link className="font-medium underline underline-offset-4" href={`${base}/rates/plans`}>{t('go_rate_plans')}</Link>,
        rooms: <Link className="font-medium underline underline-offset-4" href={`${base}/settings/rooms`}>{t('go_rooms')}</Link>,
      }}
      onChanged={() => router.refresh()}
    />
  );
}
