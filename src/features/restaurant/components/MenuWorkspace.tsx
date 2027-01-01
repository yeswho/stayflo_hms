'use client';

import type { MenuActions, MenuCategoryView, MenuChargeCodeView, MenuFoodCost, MenuItemView, PropertyAction, PropertyRef } from './types';
import { BookOpenText } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { MenuCategoryForm, MenuItemForm } from './MenuForms';
import { MenuCategoriesTable, MenuItemsTable } from './MenuTables';

type Panel = { kind: 'category'; category?: MenuCategoryView } | { kind: 'item'; item?: MenuItemView };

type Props = {
  property: PropertyRef;
  currency: string;
  categories: MenuCategoryView[];
  items: MenuItemView[];
  chargeCodes: MenuChargeCodeView[];
  /** Editing the menu (menu.manage); without it the page is read-only. */
  actions?: MenuActions;
  /** The kitchen's sold-out switch (menu.availability). */
  setAvailability?: PropertyAction;
  /** Food cost by recipe (Unit 15.5), for menu.manage and stores.read. */
  foodCost?: MenuFoodCost;
};

/**
 * Menu settings (PRD FR-20.2, Unit 5.2): categories, then items grouped by category. Create and edit happen
 * in a right-hand sheet; nothing is deleted, only switched off. Kitchen staff see the same list with the
 * sold-out switch and nothing else.
 */
export function MenuWorkspace(props: Props & { onChanged: () => void }) {
  const t = useTranslations('MenuPage');
  const tForms = useTranslations('Forms');
  const [panel, setPanel] = useState<Panel | null>(null);
  // One idempotency key per opened form: a retried submission creates nothing twice
  const [submissionKey, setSubmissionKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, startBusy] = useTransition();
  const { actions } = props;

  const itemCounts: Record<string, number> = {};
  for (const item of props.items) {
    if (item.isActive) {
      itemCounts[item.categoryId] = (itemCounts[item.categoryId] ?? 0) + 1;
    }
  }
  const hasOpenCategory = props.categories.some(c => c.isActive);
  const hasChargeCode = props.chargeCodes.some(c => c.isActive);

  const open = (next: Panel) => {
    setNotice(null);
    setError(null);
    setSubmissionKey(crypto.randomUUID());
    setPanel(next);
  };
  const call = (action: PropertyAction, input: Record<string, unknown>) => action({ ...props.property, input, idempotencyKey: submissionKey });
  const done = (message: string) => {
    setPanel(null);
    setNotice(message);
    props.onChanged();
  };

  const toggleActive = (kind: 'category' | 'item', id: string, active: boolean) => {
    if (!actions) {
      return;
    }
    setError(null);
    startBusy(async () => {
      const result = await (kind === 'category' ? actions.setCategoryActive : actions.setItemActive)({ ...props.property, input: { id, active } });
      if (result.ok) {
        done(active ? t('notice_reactivated') : t('notice_deactivated'));
        return;
      }
      const reason = result.error.fieldErrors?.id?.[0] ?? result.error.fieldErrors?.categoryId?.[0];
      setError(reason === 'has_items' ? t('error_category_has_items') : reason === 'inactive' ? t('error_category_inactive') : tForms('error_generic'));
    });
  };

  const setAvailability = (item: MenuItemView, available: boolean) => {
    if (!props.setAvailability) {
      return;
    }
    setNotice(null);
    setError(null);
    startBusy(async () => {
      const result = await props.setAvailability!({ ...props.property, input: { id: item.id, available } });
      if (result.ok) {
        setNotice(available ? t('notice_available', { name: item.name }) : t('notice_sold_out', { name: item.name }));
        props.onChanged();
        return;
      }
      setError(result.error.code === 'FORBIDDEN' ? tForms('error_forbidden') : tForms('error_generic'));
    });
  };

  const activeToggle = (kind: 'category' | 'item', record: { id: string; isActive: boolean }) => (
    <Button type="button" variant="outline" className="ml-auto" pending={busy} onClick={() => toggleActive(kind, record.id, !record.isActive)}>
      {record.isActive ? t('deactivate') : t('reactivate')}
    </Button>
  );

  const title = panel?.kind === 'category'
    ? (panel.category ? t('edit_category_title', { name: panel.category.name }) : t('new_category_title'))
    : panel?.item ? t('edit_item_title', { name: panel.item.name }) : t('new_item_title');

  const empty = (heading: string, body: string) => (
    <EmptyState icon={BookOpenText} title={heading} description={body} />
  );

  return (
    <div>
      {/* Always mounted so screen readers announce the change; takes no space while empty */}
      <p role="status" className={notice ? 'mb-6 text-sm' : 'sr-only'}>{notice}</p>
      {/* While the sheet is open, its own copy of the error shows (the page behind it is inert) */}
      {error && !panel && (
        <p
          role="alert"
          className="mb-6 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      <div className="space-y-10">
        <section aria-labelledby="menu-categories-heading" className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 id="menu-categories-heading" className="text-base font-semibold">{t('categories_title')}</h2>
            {actions && <Button size="sm" variant="outline" onClick={() => open({ kind: 'category' })}>{t('add_category')}</Button>}
          </div>
          {props.categories.length === 0
            ? empty(t('empty_categories_title'), actions ? t('empty_categories_body') : t('empty_read_only'))
            : <MenuCategoriesTable categories={props.categories} itemCounts={itemCounts} onEdit={actions && (category => open({ kind: 'category', category }))} />}
        </section>

        {props.categories.length > 0 && (
          <section aria-labelledby="menu-items-heading" className="space-y-3">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <h2 id="menu-items-heading" className="text-base font-semibold">
                {t('items_title')}
                <span className="
                  ml-2 num text-sm font-normal text-muted-foreground
                "
                >
                  {props.items.filter(item => item.isActive).length}
                </span>
              </h2>
              {actions && hasOpenCategory && hasChargeCode && <Button size="sm" onClick={() => open({ kind: 'item' })}>{t('add_item')}</Button>}
            </div>
            {actions && !hasChargeCode && (
              <p className="text-sm text-muted-foreground">
                {t('no_charge_codes')}
              </p>
            )}
            {props.items.length === 0
              ? empty(t('empty_items_title'), actions ? t('empty_items_body') : t('empty_read_only'))
              : (
                  <MenuItemsTable
                    categories={props.categories}
                    items={props.items}
                    chargeCodes={props.chargeCodes}
                    currency={props.currency}
                    busy={busy}
                    onEdit={actions && (item => open({ kind: 'item', item }))}
                    onAvailability={props.setAvailability && setAvailability}
                    foodCost={props.foodCost}
                  />
                )}
          </section>
        )}

        {actions && (
          <Sheet open={panel !== null} onOpenChange={isOpen => !isOpen && setPanel(null)}>
            <SheetContent className="
              w-full gap-0
              sm:max-w-md
            "
            >
              <SheetHeader className="px-5 pt-5 pb-4">
                <SheetTitle>{title}</SheetTitle>
                <SheetDescription>{panel?.kind === 'category' ? t('category_description') : t('item_description')}</SheetDescription>
              </SheetHeader>
              {error && (
                <p
                  role="alert"
                  className="mx-5 mb-4 text-sm text-destructive"
                >
                  {error}
                </p>
              )}
              {panel?.kind === 'category' && (
                <MenuCategoryForm
                  initial={panel.category}
                  onSubmit={input => panel.category ? call(actions.updateCategory, { ...input, id: panel.category.id }) : call(actions.createCategory, input)}
                  onSaved={() => done(panel.category ? t('notice_saved') : t('notice_category_created'))}
                  footer={panel.category && activeToggle('category', panel.category)}
                />
              )}
              {panel?.kind === 'item' && (
                <MenuItemForm
                  initial={panel.item}
                  categories={props.categories}
                  chargeCodes={props.chargeCodes}
                  currency={props.currency}
                  onSubmit={input => panel.item ? call(actions.updateItem, { ...input, id: panel.item.id }) : call(actions.createItem, input)}
                  onSaved={() => done(panel.item ? t('notice_saved') : t('notice_item_created'))}
                  footer={panel.item && activeToggle('item', panel.item)}
                />
              )}
            </SheetContent>
          </Sheet>
        )}
      </div>
    </div>
  );
}

/** The menu workspace, reloading the page's server data after each change. */
export function MenuManager(props: Props) {
  const router = useRouter();
  return <MenuWorkspace {...props} onChanged={() => router.refresh()} />;
}
