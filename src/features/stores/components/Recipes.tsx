'use client';

import type { DishCostRow, RecipesView } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { ChefHat, Plus, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { Field } from '@/components/form/Field';
import { describedBy } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { divRoundHalfUp, formatMoney } from '@/utils/money';
import { formatCount, toDevanagariDigits } from '@/utils/nepali-date';
import { toMilli } from '@/utils/quantity';
import { SaveRecipeInput } from '../model';
import { QuantityInput } from './QuantityInput';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;

const th = 'px-4 py-2 font-medium';
const hideSm = `
  hidden
  sm:table-cell
`;
const selectClass = `
  h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs
  outline-none
  focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50
  aria-invalid:border-destructive
`;
const QUANTITY = /^\d{1,7}(?:\.\d{1,3})?$/;

/** A share in basis points as a percentage with one decimal. */
const percent = (bps: number, locale: 'en' | 'ne') => `${formatCount(bps / 100, locale, 1)}%`;

/**
 * Stores → Recipes and food cost (Unit 15.5, FR-28.5): each dish's price before tax, what a portion costs
 * by its recipe at today's average costs, and the share of the price that is. A dish's recipe opens in the
 * side sheet (`?item=`). Recipes are for costing: a sale never moves stock.
 */
export function Recipes(props: {
  view: RecipesView;
  currency: string;
  base: string;
  property: { propertySlug: string; propertyId: string };
  save: PropertyAction | null;
}) {
  const t = useTranslations('Recipes');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const { view } = props;
  const [notice, setNotice] = useState<string | null>(null);
  const money = (minor: string | bigint) => formatMoney(BigInt(minor), props.currency, locale);
  const nameOf = (row: { name: string; nameNe: string | null }) => (locale === 'ne' && row.nameNe ? row.nameNe : row.name);
  const dish = view.open ? view.dishes.find(d => d.menuItemId === view.open!.menuItemId) ?? null : null;
  const costed = view.dishes.filter(d => d.recipe !== null);

  if (view.dishes.length === 0) {
    return <EmptyState icon={ChefHat} title={t('empty_title')} description={t('empty_body')} />;
  }

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        {t('summary', { costed: formatCount(costed.length, locale), dishes: formatCount(view.dishes.length, locale) })}
      </p>
      {notice && (
        <p
          role="status"
          className="text-sm text-muted-foreground"
        >
          {notice}
        </p>
      )}
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full text-sm">
          <caption className="sr-only">{t('table_caption')}</caption>
          <thead className="border-b text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className={th}>{t('col_dish')}</th>
              <th scope="col" className={cn(th, hideSm)}>{t('col_category')}</th>
              <th scope="col" className={cn(th, 'text-right')}>{t('col_price')}</th>
              <th scope="col" className={cn(th, 'text-right')}>{t('col_cost')}</th>
              <th scope="col" className={cn(th, 'text-right')}>{t('col_share')}</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {view.dishes.map(row => (
              <tr key={row.menuItemId}>
                <th scope="row" className="px-4 py-2.5 text-left font-normal">
                  <Link
                    href={`${props.base}?item=${row.menuItemId}`}
                    scroll={false}
                    className="
                      font-medium underline-offset-4
                      hover:underline
                      focus-visible:underline
                    "
                  >
                    {nameOf(row)}
                  </Link>
                  {!row.isActive && (
                    <span className="ml-2 text-xs text-muted-foreground">
                      {t('inactive')}
                    </span>
                  )}
                  <span className="
                    block text-xs text-muted-foreground
                    sm:hidden
                  "
                  >
                    {locale === 'ne' && row.categoryNe ? row.categoryNe : row.category}
                  </span>
                </th>
                <td className={cn('px-4 py-2.5 text-muted-foreground', hideSm)}>
                  {locale === 'ne' && row.categoryNe ? row.categoryNe : row.category}
                  {row.catering && <span className="ml-1">{t('catering')}</span>}
                </td>
                <td className="px-4 py-2.5 text-right num whitespace-nowrap">{money(row.priceMinor)}</td>
                <td className="px-4 py-2.5 text-right num whitespace-nowrap">
                  {row.recipe
                    ? money(row.recipe.costMinor)
                    : (
                        <span className="text-muted-foreground">
                          {t('no_recipe')}
                        </span>
                      )}
                </td>
                <td className="px-4 py-2.5 text-right num whitespace-nowrap">
                  {row.recipe?.foodCostBps != null ? percent(row.recipe.foodCostBps, locale) : '—'}
                  {row.recipe?.incomplete && (
                    <span className="block text-xs text-signal-warn">
                      {t('incomplete')}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">{t('footnote')}</p>

      <Sheet open={dish !== null} onOpenChange={next => !next && router.push(props.base, { scroll: false })}>
        <SheetContent className="
          w-full overflow-y-auto p-0
          sm:max-w-lg
        "
        >
          {dish && view.open && (
            <RecipeForm
              key={dish.menuItemId}
              dish={dish}
              open={view.open}
              items={view.items}
              currency={props.currency}
              property={props.property}
              save={props.save}
              onDone={(removed) => {
                setNotice(removed ? t('removed', { dish: nameOf(dish) }) : t('saved', { dish: nameOf(dish) }));
                router.push(props.base, { scroll: false });
                router.refresh();
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

type LineDraft = { key: string; itemId: string; quantity: string };

/**
 * A dish's recipe: the stock a batch uses and the portions it makes, with each line's cost and the portion's
 * cost and share of the price worked out as it is typed. Read only without `menu.manage`.
 */
function RecipeForm(props: {
  dish: DishCostRow;
  open: NonNullable<RecipesView['open']>;
  items: RecipesView['items'];
  currency: string;
  property: { propertySlug: string; propertyId: string };
  save: PropertyAction | null;
  onDone: (removed: boolean) => void;
}) {
  const t = useTranslations('Recipes');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { dish } = props;
  const readOnly = props.save === null;
  const money = (minor: bigint) => formatMoney(minor, props.currency, locale);
  const digits = (text: string) => (locale === 'ne' ? toDevanagariDigits(text) : text);
  const nameOf = (row: { name: string; nameNe: string | null }) => (locale === 'ne' && row.nameNe ? row.nameNe : row.name);
  const blank = (): LineDraft => ({ key: crypto.randomUUID(), itemId: '', quantity: '' });
  const [portions, setPortions] = useState(String(props.open.portions));
  const [lines, setLines] = useState<LineDraft[]>(() =>
    props.open.lines.length > 0 ? props.open.lines.map(l => ({ key: crypto.randomUUID(), itemId: l.itemId, quantity: l.quantity })) : [blank()],
  );
  const [removing, setRemoving] = useState(false);
  const form = useActionForm(
    SaveRecipeInput,
    input => props.save!({ ...props.property, input }),
    result => props.onDone((result.data as { removed?: boolean }).removed === true),
    {
      explain: (field) => {
        if (field.endsWith('.quantity')) {
          return t('error_quantity');
        }
        if (field.endsWith('.itemId')) {
          return t('error_item');
        }
        return ({ portions: t('error_portions'), lines: t('error_lines') } as Record<string, string>)[field];
      },
    },
  );
  const err = form.fieldErrors;
  const update = (key: string, patch: Partial<LineDraft>) => setLines(all => all.map(l => (l.key === key ? { ...l, ...patch } : l)));
  const used = new Set(lines.map(l => l.itemId));
  // Live costs, from one unit's cost today; the server works the saved figure the same way
  const lineCost = (line: LineDraft) => {
    const item = props.items.find(i => i.id === line.itemId);
    if (!item?.unitCostMinor || !QUANTITY.test(line.quantity.trim())) {
      return null;
    }
    return divRoundHalfUp(toMilli(line.quantity.trim()) * BigInt(item.unitCostMinor), 1000n);
  };
  const portionsNumber = /^\d{1,4}$/.test(portions.trim()) && Number(portions) >= 1 ? Number(portions) : null;
  const batch = lines.reduce((sum, line) => sum + (lineCost(line) ?? 0n), 0n);
  const portionCost = portionsNumber ? divRoundHalfUp(batch, BigInt(portionsNumber)) : null;
  const price = BigInt(dish.priceMinor);
  const share = portionCost !== null && price > 0n ? Number(divRoundHalfUp(portionCost * 10000n, price)) : null;
  const picked = () => lines.filter(l => l.itemId !== '' || l.quantity !== '').map(l => ({ itemId: l.itemId, quantity: l.quantity }));

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        setRemoving(false);
        form.submit({ menuItemId: dish.menuItemId, portions, lines: picked() } as never);
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{nameOf(dish)}</SheetTitle>
        <SheetDescription>{t('sheet_description', { price: money(price) })}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        <Field id="rc-portions" label={t('portions')} hint={t('portions_hint')} error={err.portions}>
          <Input
            id="rc-portions"
            inputMode="numeric"
            className="w-24 num"
            value={portions}
            readOnly={readOnly}
            onChange={e => setPortions(e.target.value)}
            {...describedBy('rc-portions', err.portions, true)}
          />
        </Field>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('lines')}</legend>
          {err.lines && <p className="text-xs text-destructive">{err.lines}</p>}
          {props.items.length === 0
            ? (
                <p className="
                  rounded-md border border-dashed px-3 py-4 text-center text-sm
                  text-muted-foreground
                "
                >
                  {t('no_items')}
                </p>
              )
            : (
                <ol className="space-y-2">
                  {lines.map((line, index) => {
                    const item = props.items.find(i => i.id === line.itemId);
                    const cost = lineCost(line);
                    const lineError = err[`lines.${index}.itemId`] ?? err[`lines.${index}.quantity`];
                    return (
                      <li key={line.key} className="space-y-1">
                        <div className="
                          grid grid-cols-[1fr_7rem_6rem_auto] items-end gap-2
                        "
                        >
                          <div className="space-y-1">
                            <Label
                              htmlFor={`rc-${index}-item`}
                              className={cn(index > 0 && `sr-only`)}
                            >
                              {t('item')}
                            </Label>
                            <select
                              id={`rc-${index}-item`}
                              className={selectClass}
                              value={line.itemId}
                              disabled={readOnly}
                              aria-invalid={err[`lines.${index}.itemId`] ? true : undefined}
                              onChange={e => update(line.key, { itemId: e.target.value })}
                            >
                              <option value="">{t('item_pick')}</option>
                              {props.items.filter(i => i.id === line.itemId || (i.isActive && !used.has(i.id))).map(i => <option key={i.id} value={i.id}>{nameOf(i)}</option>)}
                            </select>
                          </div>
                          <div className="space-y-1">
                            <Label
                              htmlFor={`rc-${index}-qty`}
                              className={cn(index > 0 && `sr-only`)}
                            >
                              {t('quantity')}
                            </Label>
                            <QuantityInput
                              id={`rc-${index}-qty`}
                              label={item ? t('quantity_in', { unit: t(`unit_${item.unit}`) }) : t('quantity')}
                              unit={item ? t(`unit_${item.unit}`) : null}
                              value={line.quantity}
                              readOnly={readOnly}
                              invalid={Boolean(err[`lines.${index}.quantity`])}
                              describedBy={lineError ? `rc-${index}-error` : undefined}
                              onChange={quantity => update(line.key, { quantity })}
                            />
                          </div>
                          <p
                            className="
                              pb-2 text-right num text-sm whitespace-nowrap
                              text-muted-foreground
                            "
                            aria-label={t('line_cost')}
                          >
                            {cost === null ? (item && !item.unitCostMinor ? t('no_cost') : '—') : money(cost)}
                          </p>
                          {readOnly
                            ? <span aria-hidden="true" className="w-9" />
                            : (
                                <Button
                                  type="button"
                                  size="icon"
                                  variant="ghost"
                                  aria-label={t('line_remove', { number: index + 1 })}
                                  disabled={lines.length === 1}
                                  onClick={() => setLines(all => all.filter(l => l.key !== line.key))}
                                >
                                  <X aria-hidden="true" />
                                </Button>
                              )}
                        </div>
                        {lineError && (
                          <p
                            id={`rc-${index}-error`}
                            className="text-xs text-destructive"
                          >
                            {lineError}
                          </p>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
          {!readOnly && props.items.filter(i => i.isActive).length > lines.length && (
            <Button type="button" size="sm" variant="outline" onClick={() => setLines(all => [...all, blank()])}>
              <Plus aria-hidden="true" />
              {t('line_add')}
            </Button>
          )}
        </fieldset>
        <dl className="
          grid grid-cols-3 gap-px overflow-hidden rounded-lg border bg-border
          text-sm
        "
        >
          <div className="bg-card px-3 py-2">
            <dt className="text-xs text-muted-foreground">{t('batch_cost')}</dt>
            <dd className="num font-medium">{money(batch)}</dd>
          </div>
          <div className="bg-card px-3 py-2">
            <dt className="text-xs text-muted-foreground">{t('portion_cost')}</dt>
            <dd className="num font-medium">{portionCost === null ? '—' : money(portionCost)}</dd>
          </div>
          <div className="bg-card px-3 py-2">
            <dt className="text-xs text-muted-foreground">{t('col_share')}</dt>
            <dd className="num font-medium">{share === null ? '—' : percent(share, locale)}</dd>
          </div>
        </dl>
        <p className="text-xs text-muted-foreground">{t('sheet_footnote', { portions: digits(portionsNumber ? String(portionsNumber) : '1') })}</p>
      </div>
      {!readOnly && (
        <SheetFooter className="border-t px-5 py-4">
          {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            {props.open.lines.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                disabled={form.pending}
                onClick={() => {
                  setRemoving(true);
                  form.submit({ menuItemId: dish.menuItemId, portions: '1', lines: [] } as never);
                }}
              >
                {t('remove')}
              </Button>
            )}
            <Button type="submit" pending={form.pending && !removing}>{form.pending && !removing ? t('saving') : t('save')}</Button>
          </div>
        </SheetFooter>
      )}
    </form>
  );
}
