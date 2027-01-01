'use client';

import type { MenuCategoryView, MenuChargeCodeView, MenuFoodCost, MenuItemView } from './types';
import { useLocale, useTranslations } from 'next-intl';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Link } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatMoney } from '@/utils/money';
import { formatCount } from '@/utils/nepali-date';

const th = 'px-3 py-2 text-xs font-medium text-muted-foreground';
const td = 'px-3 py-2';
/** Secondary columns hidden on phones: drop columns, never reflow the table. */
const wide = 'max-sm:hidden';
/** Repeated row actions stay quiet until hovered or focused. */
const quiet = `
  text-muted-foreground
  hover:text-foreground
  focus-visible:text-foreground
`;

function Muted(props: { children: React.ReactNode }) {
  return <Badge variant="outline" className="font-normal text-muted-foreground">{props.children}</Badge>;
}

/** Menu categories with how many active items each has. */
export function MenuCategoriesTable(props: {
  categories: MenuCategoryView[];
  itemCounts: Record<string, number>;
  onEdit?: (category: MenuCategoryView) => void;
}) {
  const t = useTranslations('MenuPage');

  return (
    <div className="overflow-x-auto rounded-md border bg-card">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{t('categories_title')}</caption>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={cn(th, 'w-1/3')}>{t('column_name')}</th>
            <th scope="col" className={cn(th, wide, 'w-full')}>{t('column_name_ne')}</th>
            <th scope="col" className={cn(th, 'text-right')}>{t('column_items')}</th>
            {props.onEdit && (
              <th scope="col" className={th}>
                <span className="sr-only">
                  {t('column_actions')}
                </span>
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {props.categories.map(category => (
            <tr
              key={category.id}
              className={cn(`
                border-b
                last:border-0
              `, !category.isActive && `text-muted-foreground`)}
            >
              <th scope="row" className={cn(td, 'font-normal whitespace-nowrap')}>
                <span className="flex items-center gap-2">
                  {category.name}
                  {category.kind === 'catering' && <Muted>{t('kind_catering')}</Muted>}
                  {!category.isActive && <Muted>{t('inactive')}</Muted>}
                </span>
              </th>
              <td className={cn(td, wide)} lang="ne">
                {category.nameNe ?? (
                  <span className="text-muted-foreground">
                    –
                  </span>
                )}
              </td>
              <td className={cn(td, 'text-right num')}>{props.itemCounts[category.id] ?? 0}</td>
              {props.onEdit && (
                <td className="p-1 text-right">
                  <Button variant="ghost" size="sm" className={quiet} aria-label={t('edit_category_label', { name: category.name })} onClick={() => props.onEdit!(category)}>
                    {t('edit')}
                  </Button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Every item, grouped under its category in the categories' order, with price and the sold-out switch. */
export function MenuItemsTable(props: {
  categories: MenuCategoryView[];
  items: MenuItemView[];
  chargeCodes: MenuChargeCodeView[];
  currency: string;
  onEdit?: (item: MenuItemView) => void;
  /** Present for menu.availability: marks an active item sold out or back on. */
  onAvailability?: (item: MenuItemView, available: boolean) => void;
  busy?: boolean;
  /** Each dish's food cost by its recipe (Unit 15.5), for those who may see it, with the recipes page. */
  foodCost?: MenuFoodCost;
}) {
  const t = useTranslations('MenuPage');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const codeOf = new Map(props.chargeCodes.map(code => [code.id, code.code]));
  const groups = props.categories
    .map(category => ({ category, items: props.items.filter(item => item.categoryId === category.id) }))
    .filter(group => group.items.length > 0);
  const columns = 5 + (props.foodCost ? 1 : 0) + (props.onAvailability ? 1 : 0) + (props.onEdit ? 1 : 0);
  // On a phone the sold-out switch is the job; editing the menu is a desktop or tablet task
  const editCell = props.onAvailability ? wide : undefined;

  return (
    <div className="overflow-x-auto rounded-md border bg-card">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{t('items_title')}</caption>
        <thead className="border-b bg-muted/40">
          <tr>
            <th scope="col" className={cn(th, 'w-full')}>{t('column_item')}</th>
            <th scope="col" className={cn(th, wide, 'whitespace-nowrap')}>{t('column_code')}</th>
            <th scope="col" className={cn(th, wide, 'whitespace-nowrap')}>{t('column_charge_code')}</th>
            <th
              scope="col"
              className={cn(th, wide, `text-right whitespace-nowrap`)}
            >
              {t('column_prep')}
            </th>
            <th scope="col" className={cn(th, 'text-right')}>{t('column_price')}</th>
            {props.foodCost && (
              <th
                scope="col"
                className={cn(th, wide, `text-right whitespace-nowrap`)}
              >
                {t('column_food_cost')}
              </th>
            )}
            {props.onAvailability && (
              <th scope="col" className={th}>
                <span className="sr-only">
                  {t('column_availability')}
                </span>
              </th>
            )}
            {props.onEdit && (
              <th scope="col" className={cn(th, editCell)}>
                <span className="sr-only">
                  {t('column_actions')}
                </span>
              </th>
            )}
          </tr>
        </thead>
        {groups.map(({ category, items }) => (
          <tbody key={category.id}>
            <tr className="border-b bg-muted/60">
              <th
                scope="colgroup"
                colSpan={columns}
                className="px-3 py-1.5 text-xs font-medium"
              >
                {category.name}
                {category.kind === 'catering' && (
                  <span className="text-muted-foreground">
                    {` · ${t('kind_catering')}`}
                  </span>
                )}
                <span className="text-muted-foreground">{` · ${t('item_count', { count: items.filter(item => item.isActive).length })}`}</span>
              </th>
            </tr>
            {items.map(item => (
              <tr
                key={item.id}
                className={cn('border-b', !item.isActive && `
                  text-muted-foreground
                `)}
              >
                <th scope="row" className={cn(td, 'font-normal')}>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className={item.isActive && item.isAvailable
                      ? `font-medium`
                      : undefined}
                    >
                      {item.name}
                    </span>
                    {item.isVeg && <Muted>{t('veg')}</Muted>}
                    {!item.isActive && <Muted>{t('inactive')}</Muted>}
                    {item.isActive && !item.isAvailable && (
                      <Badge
                        variant="outline"
                        className="font-normal"
                      >
                        {t('sold_out')}
                      </Badge>
                    )}
                  </span>
                  {item.nameNe && (
                    <span
                      lang="ne"
                      className="block text-xs text-muted-foreground"
                    >
                      {item.nameNe}
                    </span>
                  )}
                </th>
                <td className={cn(td, wide, 'num whitespace-nowrap')}>
                  {item.code ?? (
                    <span className="text-muted-foreground">
                      –
                    </span>
                  )}
                </td>
                <td className={cn(td, wide, 'num text-muted-foreground')}>{codeOf.get(item.chargeCodeId) ?? ''}</td>
                <td className={cn(td, wide, 'text-right num whitespace-nowrap')}>{t('minutes', { count: item.avgPrepMinutes })}</td>
                <td className={cn(td, 'text-right num whitespace-nowrap')}>{formatMoney(BigInt(item.priceMinor), props.currency, locale, { symbol: false })}</td>
                {props.foodCost && (
                  <td className={cn(td, wide, 'text-right num whitespace-nowrap')}>
                    <FoodCostCell item={item} foodCost={props.foodCost} currency={props.currency} />
                  </td>
                )}
                {props.onAvailability && (
                  <td className="p-1 text-right">
                    {item.isActive && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className={cn(quiet, 'whitespace-nowrap')}
                        pending={props.busy}
                        aria-label={item.isAvailable ? t('mark_sold_out_label', { name: item.name }) : t('mark_available_label', { name: item.name })}
                        onClick={() => props.onAvailability!(item, !item.isAvailable)}
                      >
                        {item.isAvailable ? t('mark_sold_out') : t('mark_available')}
                      </Button>
                    )}
                  </td>
                )}
                {props.onEdit && (
                  <td className={cn('p-1 text-right', editCell)}>
                    <Button variant="ghost" size="sm" className={quiet} aria-label={t('edit_item_label', { name: item.name })} onClick={() => props.onEdit!(item)}>
                      {t('edit')}
                    </Button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}

/** A dish's share of its price that its recipe costs, linking to the recipe; or a link to write one. */
function FoodCostCell(props: { item: MenuItemView; foodCost: MenuFoodCost; currency: string }) {
  const t = useTranslations('MenuPage');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const cost = props.foodCost.costs[props.item.id];
  const href = `${props.foodCost.recipesHref}?item=${props.item.id}`;
  const link = `
    underline-offset-4
    hover:underline
    focus-visible:underline
  `;
  if (!cost) {
    return props.item.isActive
      ? <Link href={href} className={cn(link, 'font-sans text-muted-foreground')}>{t('food_cost_add')}</Link>
      : null;
  }
  return (
    <Link href={href} className={link} aria-label={t('food_cost_label', { name: props.item.name, cost: formatMoney(BigInt(cost.costMinor), props.currency, locale) })}>
      {cost.foodCostBps === null ? '—' : `${formatCount(cost.foodCostBps / 100, locale, 1)}%`}
      {cost.incomplete && <span className="ml-1 text-signal-warn">*</span>}
    </Link>
  );
}
