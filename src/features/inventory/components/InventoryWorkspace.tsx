'use client';

import type { InventoryGridData, PropertyAction, PropertyRef } from './types';
import type { FiscalCalendar } from '@/utils/fiscal-year';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { InventoryGrid } from './InventoryGrid';
import { OverbookForm } from './OverbookForm';

/**
 * Inventory page body (PRD FR-3.2, FR-4.4): the availability grid, a navigation slot for moving through
 * the nights, and the overbooking sheet. Without `setOverbookAllowance` it is read-only.
 */
export function InventoryWorkspace(props: {
  property: PropertyRef;
  grid: InventoryGridData;
  businessDate: string;
  calendar: FiscalCalendar;
  /** Range label and previous / today / next links (rendered by the page, which owns routing). */
  navigation: React.ReactNode;
  setOverbookAllowance?: PropertyAction;
  /** Called after a successful change, to reload the server data. */
  onChanged: () => void;
}) {
  const t = useTranslations('InventoryPage');
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const { grid, setOverbookAllowance } = props;

  return (
    <div>
      {/* Always mounted so screen readers announce the change; takes no space while empty */}
      <p role="status" className={notice ? 'mb-6 text-sm' : 'sr-only'}>{notice}</p>

      {grid.types.length === 0
        ? (
            <div className="
              rounded-md border border-dashed bg-card px-5 py-8 text-sm
            "
            >
              <p className="font-medium">{t('empty_title')}</p>
              <p className="mt-1 text-muted-foreground">{t('empty_body')}</p>
            </div>
          )
        : (
            <section aria-labelledby="inventory-heading" className="space-y-3">
              <h2 id="inventory-heading" className="sr-only">{t('grid_caption')}</h2>
              <div className="flex flex-wrap items-center justify-between gap-3">
                {props.navigation}
                {setOverbookAllowance && (
                  <Button
                    size="sm"
                    onClick={() => {
                      setNotice(null);
                      setOpen(true);
                    }}
                  >
                    {t('set_overbooking')}
                  </Button>
                )}
              </div>
              <InventoryGrid grid={grid} businessDate={props.businessDate} />
              <p className="text-xs text-muted-foreground">{t('legend')}</p>
            </section>
          )}

      {setOverbookAllowance && grid.types.length > 0 && (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent className="
            w-full gap-0
            sm:max-w-md
          "
          >
            <SheetHeader className="px-5 pt-5 pb-4">
              <SheetTitle>{t('sheet_title')}</SheetTitle>
              <SheetDescription>{t('sheet_description')}</SheetDescription>
            </SheetHeader>
            {open && (
              <OverbookForm
                types={grid.types}
                defaults={{ roomTypeId: grid.types[0]!.id, from: grid.from, to: grid.from }}
                businessDate={props.businessDate}
                horizonEnd={grid.horizonEnd}
                calendar={props.calendar}
                onSubmit={input => setOverbookAllowance({ ...props.property, input })}
                onSaved={(nights) => {
                  setOpen(false);
                  setNotice(t('notice_saved', { count: nights }));
                  props.onChanged();
                }}
              />
            )}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
