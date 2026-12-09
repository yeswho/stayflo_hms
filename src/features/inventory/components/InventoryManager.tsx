'use client';

import type { InventoryGridData, PropertyAction, PropertyRef } from './types';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { useLocale, useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { addDays } from '@/utils/BusinessDate';
import { adToBs, formatAd, formatBs, isAdInBsRange } from '@/utils/nepali-date';
import { InventoryWorkspace } from './InventoryWorkspace';

/** The inventory workspace with URL-driven date navigation (`?from=`) and a data reload after each change. */
export function InventoryManager(props: {
  property: PropertyRef;
  grid: InventoryGridData;
  businessDate: string;
  calendar: FiscalCalendar;
  /** The last first-night a full window can start on (horizon end − 13). */
  latestStart: string;
  setOverbookAllowance?: PropertyAction;
}) {
  const t = useTranslations('InventoryPage');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const { grid } = props;
  const last = grid.nights.at(-1)!;
  const step = grid.nights.length;
  const href = (from: string) => ({ pathname: `/dashboard/${props.property.propertySlug}/inventory`, query: { from } });
  const bs = (date: string) => (isAdInBsRange(date) ? formatBs(adToBs(date), { locale }) : null);
  const bsRange = props.calendar === 'nepal' && bs(grid.from) && bs(last) ? `${bs(grid.from)} – ${bs(last)}` : null;

  const navLink = (label: string, from: string, enabled: boolean) => (enabled
    ? <Button asChild size="sm" variant="outline"><Link href={href(from)}>{label}</Link></Button>
    : <Button size="sm" variant="outline" disabled>{label}</Button>);

  const navigation = (
    <nav
      aria-label={t('navigation_label')}
      className="flex flex-wrap items-center gap-x-4 gap-y-2"
    >
      <div className="flex gap-2">
        {navLink(t('previous'), addDays(grid.from, -step) < props.businessDate ? props.businessDate : addDays(grid.from, -step), grid.from > props.businessDate)}
        {navLink(t('today'), props.businessDate, grid.from !== props.businessDate)}
        {navLink(t('next'), addDays(grid.from, step) > props.latestStart ? props.latestStart : addDays(grid.from, step), grid.from < props.latestStart)}
      </div>
      <p className="text-sm">
        <span className="font-medium">{`${formatAd(grid.from, locale)} – ${formatAd(last, locale)}`}</span>
        {bsRange && <span className="ml-2 text-muted-foreground">{t('bs_range', { range: bsRange })}</span>}
      </p>
    </nav>
  );

  return <InventoryWorkspace {...props} navigation={navigation} onChanged={() => router.refresh()} />;
}
