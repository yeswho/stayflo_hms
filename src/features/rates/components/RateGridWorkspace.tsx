'use client';

import type { PropertyAction, PropertyRef, RateGridActions, RateGridData } from './types';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { Table2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { formatAd } from '@/utils/nepali-date';
import { canonicalPrice, gridAmount } from './gridHelpers';
import { PricesForm } from './PricesForm';
import { RateGrid } from './RateGrid';
import { RestrictionsForm } from './RestrictionsForm';

const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];

/**
 * Rate grid page body (PRD FR-4.2, FR-4.3): one plan's prices and restrictions by room type and night.
 * Base-plan prices are edited in the cell; ranges in the side sheets. Without `actions` it is read-only.
 */
export function RateGridWorkspace(props: {
  property: PropertyRef;
  grid: RateGridData;
  businessDate: string;
  calendar: FiscalCalendar;
  /** The plan select (the manager owns routing). */
  planPicker: React.ReactNode;
  /** Range label, previous / today / next links and the window size. */
  navigation: React.ReactNode;
  /** Empty states link to these pages. */
  links: { ratePlans: React.ReactNode; rooms: React.ReactNode };
  actions?: RateGridActions;
  /** Called after a successful change, to reload the server data. */
  onChanged: () => void;
}) {
  const t = useTranslations('RateGridPage');
  const tForms = useTranslations('Forms');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const [sheet, setSheet] = useState<'prices' | 'restrictions' | null>(null);
  const [submissionKey, setSubmissionKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [cellNotice, setCellNotice] = useState('');
  const [saved, setSaved] = useState<Record<string, string>>({});
  const { grid, actions } = props;
  const plan = grid.plan;
  const derived = Boolean(plan?.parentCode);

  const call = (action: PropertyAction, input: Record<string, unknown>) =>
    action({ ...props.property, input, idempotencyKey: submissionKey });
  const open = (next: 'prices' | 'restrictions') => {
    setNotice(null);
    setSubmissionKey(crypto.randomUUID());
    setSheet(next);
  };
  const done = (message: string) => {
    setSheet(null);
    setNotice(message);
    props.onChanged();
  };

  const savePrice = async (roomTypeId: string, night: string, typed: string) => {
    const price = canonicalPrice(typed, grid.currency);
    if (!actions || !plan) {
      return { ok: false as const, message: tForms('error_generic') };
    }
    if (price === null) {
      return { ok: false as const, message: t('invalid_price') };
    }
    const result = await actions.setPrices({
      ...props.property,
      input: { ratePlanId: plan.id, roomTypeIds: [roomTypeId], from: night, to: night, weekdays: ALL_DAYS, change: { mode: 'set', amount: price, extraAdult: '', extraChild: '' } },
    });
    if (!result.ok) {
      const reason = Object.values(result.error.fieldErrors ?? {})[0]?.[0];
      return {
        ok: false as const,
        message: result.error.code === 'FORBIDDEN'
          ? tForms('error_forbidden')
          : reason === 'decimals' ? t('error_decimals', { currency: grid.currency }) : reason === 'past' ? t('error_past', { date: formatAd(props.businessDate, locale) }) : tForms('error_generic'),
      };
    }
    // Rules may price the night from it (Unit 12.3): then the refreshed grid shows what sells, not the base typed
    if ((result.data as { repriced?: number }).repriced === 0) {
      setSaved(current => ({ ...current, [`${plan.id}|${roomTypeId}|${night}`]: price }));
    }
    const type = grid.types.find(row => row.id === roomTypeId)!;
    setCellNotice(t('notice_cell_saved', { price: `${grid.currency} ${gridAmount(price, grid.currency, locale)}`, type: type.code, date: formatAd(night, locale) }));
    props.onChanged();
    return { ok: true as const, price };
  };

  if (!plan || grid.types.length === 0) {
    return (
      <EmptyState icon={Table2} title={plan ? t('empty_types_title') : t('empty_plans_title')} description={plan ? t('empty_types_body') : t('empty_plans_body')} action={plan ? props.links.rooms : props.links.ratePlans} />
    );
  }

  const sheetDefaults = { from: grid.from, to: grid.nights.at(-1)! };

  return (
    <div>
      {/* Always mounted so screen readers announce the change; takes no space while empty */}
      <p role="status" className={notice ? 'mb-6 text-sm' : 'sr-only'}>{notice}</p>
      {/* Inline saves are announced without moving the grid under the cursor */}
      <p role="status" className="sr-only">{cellNotice}</p>

      <section aria-labelledby="rates-heading" className="space-y-3">
        <h2 id="rates-heading" className="sr-only">{t('grid_caption', { plan: plan.code })}</h2>
        <div className="flex flex-wrap items-center justify-between gap-3">
          {props.planPicker}
          {actions && (
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => open('restrictions')}>{t('edit_restrictions')}</Button>
              {!derived && <Button size="sm" onClick={() => open('prices')}>{t('edit_prices')}</Button>}
            </div>
          )}
        </div>
        {props.navigation}
        {derived && plan.adjustment && (
          <p className="text-sm text-muted-foreground">
            {t('derived_note', {
              code: plan.code,
              parent: plan.parentCode!,
              adjustment: plan.adjustment.kind === 'percent'
                ? `${plan.adjustment.value.startsWith('-') ? '−' : '+'}${plan.adjustment.value.replace(/^[-+]/, '')} %`
                : `${plan.adjustment.value.startsWith('-') ? '−' : '+'}${grid.currency} ${gridAmount(plan.adjustment.value.replace(/^[-+]/, ''), grid.currency, locale)}`,
            })}
          </p>
        )}
        <RateGrid grid={grid} businessDate={props.businessDate} saved={saved} onSavePrice={actions && !derived ? savePrice : undefined} />
        <p className="text-xs text-muted-foreground">{actions && !derived ? t('legend_editable') : t('legend')}</p>
      </section>

      {actions && (
        <Sheet open={sheet !== null} onOpenChange={isOpen => !isOpen && setSheet(null)}>
          <SheetContent className="
            w-full gap-0
            sm:max-w-md
          "
          >
            <SheetHeader className="px-5 pt-5 pb-4">
              <SheetTitle>{sheet === 'prices' ? t('prices_title', { plan: plan.code }) : t('restrictions_title')}</SheetTitle>
              <SheetDescription>{sheet === 'prices' ? t('prices_description') : t('restrictions_description')}</SheetDescription>
            </SheetHeader>
            {sheet === 'prices' && (
              <PricesForm
                plan={plan}
                types={grid.types}
                defaults={sheetDefaults}
                businessDate={props.businessDate}
                horizonEnd={grid.horizonEnd}
                calendar={props.calendar}
                currency={grid.currency}
                onSubmit={input => call(actions.setPrices, input)}
                onLock={input => call(actions.lockPrices, input)}
                onSaved={(cells, mode) => done(mode === 'set'
                  ? t('notice_prices_set', { count: cells })
                  : mode === 'adjust'
                    ? t('notice_prices_adjusted', { count: cells })
                    : mode === 'lock' ? t('notice_prices_locked', { count: cells }) : t('notice_prices_unlocked', { count: cells }))}
              />
            )}
            {sheet === 'restrictions' && (
              <RestrictionsForm
                plan={plan}
                types={grid.types}
                defaults={sheetDefaults}
                businessDate={props.businessDate}
                horizonEnd={grid.horizonEnd}
                calendar={props.calendar}
                onSubmit={input => call(actions.setRestrictions, input)}
                onSaved={(nights, cleared) => done(cleared ? t('notice_restrictions_cleared', { count: nights }) : t('notice_restrictions_set', { count: nights }))}
              />
            )}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
