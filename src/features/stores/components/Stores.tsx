'use client';

import type { StockDepartment, StockUnit } from '../model';
import type { StockItemRow, StoresView } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { CircleAlert, ClipboardList, Package, Plus, Search, TriangleAlert, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useDeferredValue, useEffect, useRef, useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { Field } from '@/components/form/Field';
import { describedBy, textareaClass } from '@/components/form/fieldProps';
import { SearchSelect } from '@/components/form/SearchSelect';
import { useActionForm } from '@/components/form/useActionForm';
import { StatStrip } from '@/components/StatStrip';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatMoney, minorDigits } from '@/utils/money';
import { formatAd, formatCount, toDevanagariDigits } from '@/utils/nepali-date';
import { averageCost, fromMilli, toMilli } from '@/utils/quantity';
import { search, searchIndex } from '@/utils/search';
import { IssueStockInput, OpeningStockInput, ReturnStockInput, SaveStockItemInput, SaveStoreInput, STOCK_DEPARTMENTS, STOCK_UNITS, TransferStockInput, WasteStockInput } from '../model';
import { QuantityInput } from './QuantityInput';
import { StoresHelp } from './StoresHelp';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type Move = 'issue' | 'return' | 'transfer' | 'waste' | 'opening';
type Sheetful = Move | 'item' | 'stores' | 'count' | null;

const th = 'px-4 py-2 font-medium';
const hideSm = `
  hidden
  sm:table-cell
`;
const hideMd = `
  hidden
  md:table-cell
`;
const selectClass = `
  h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs
  outline-none
  focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50
  aria-invalid:border-destructive
`;

/**
 * Operations → Stores (Unit 15.4, FR-28.4): stock on hand and its value by store, what is at or below its
 * reorder level, each item's movements (its side sheet, `?item=`), the recent counts, and the sheets that
 * issue, move, write off and take in stock. Stock from vendors comes in on their bills.
 */
export function Stores(props: {
  view: StoresView;
  currency: string;
  base: string;
  property: { propertySlug: string; propertyId: string };
  saveStore: PropertyAction | null;
  saveItem: PropertyAction | null;
  opening: PropertyAction | null;
  issue: PropertyAction | null;
  transfer: PropertyAction | null;
  waste: PropertyAction | null;
  /** Stock a department gives back unused. */
  return: PropertyAction | null;
  canCount: boolean;
  /** Whether the kitchen's stock requests page is open to the viewer (Unit 15.5). */
  canRequests: boolean;
}) {
  const t = useTranslations('Stores');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const { view } = props;
  const [filter, setFilter] = useState<string>('all');
  const [lowOnly, setLowOnly] = useState(false);
  const [query, setQuery] = useState('');
  const typed = useDeferredValue(query).trim();
  const searchRef = useRef<HTMLInputElement>(null);
  const [sheet, setSheet] = useState<Sheetful>(null);
  const [editing, setEditing] = useState<StockItemRow | null>(null);
  const [submissionKey, setSubmissionKey] = useState(() => crypto.randomUUID());
  const [notice, setNotice] = useState<string | null>(null);
  const money = (minor: string | bigint) => formatMoney(BigInt(minor), props.currency, locale);
  const digits = (text: string) => (locale === 'ne' ? toDevanagariDigits(text) : text);
  const unit = (u: StockUnit) => t(`unit_${u}`);
  const nameOf = (row: { name: string; nameNe: string | null }) => (locale === 'ne' && row.nameNe ? row.nameNe : row.name);
  const activeStores = view.stores.filter(s => s.isActive);
  const open = (next: Sheetful, item: StockItemRow | null = null) => {
    setSubmissionKey(crypto.randomUUID());
    setNotice(null);
    setEditing(item);
    setSheet(next);
  };
  const done = (message: string) => {
    setSheet(null);
    setNotice(message);
    router.refresh();
  };
  // What the table shows: every item with stock, or everything for a store; switched-off items only while held
  const held = (item: StockItemRow) => (filter === 'all' ? item.held : item.held.filter(h => h.storeId === filter));
  // One store shows only what it holds or has held (an item that ran out stays, at 0, to be reordered);
  // all stores also show active items not stocked anywhere yet, so a new item can be found
  const inView = view.items.filter(item => held(item).length > 0 || (filter === 'all' && item.isActive));
  const quantityIn = (item: StockItemRow) => held(item).reduce((sum, h) => sum + toMilli(h.quantity), 0n);
  const valueIn = (item: StockItemRow) => held(item).reduce((sum, h) => sum + BigInt(h.valueMinor), 0n);
  const low = inView.filter(item => item.low);
  // Ran out: stocked here before (all stores: somewhere) and nothing left now
  const isOut = (item: StockItemRow) => item.isActive && held(item).length > 0 && quantityIn(item) === 0n;
  const out = inView.filter(isOut);
  const stocked = inView.filter(item => quantityIn(item) > 0n);
  // Low but not out: the summary counts each item once
  const lowOnlyCount = low.filter(item => !isOut(item)).length;
  // What to buy: low or out, each once
  const needs = inView.filter(item => item.low || isOut(item));
  // The buy list: only what is at or below its reorder level (off again once nothing is low)
  const listed = lowOnly && needs.length > 0 ? needs : inView;
  // Search the items already on the page: no request per keystroke, deferred so typing never waits
  const found = typed === '' ? null : new Set(search(searchIndex(listed, item => [item.name, item.nameNe, item.category, item.categoryNe]), typed).map(item => item.id));
  const shown = found ? listed.filter(item => found.has(item.id)) : listed;
  const filterStore = filter === 'all' ? null : view.stores.find(s => s.id === filter) ?? null;
  const totalValue = inView.reduce((sum, item) => sum + valueIn(item), 0n);
  useEffect(() => {
    // `/` jumps to the search, as in most tools, unless a field or a sheet has the keyboard
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const inspected = view.movements ? view.items.find(item => item.id === view.movements!.itemId) ?? null : null;
  const manage = props.saveStore !== null;

  if (view.stores.length === 0) {
    return (
      <div className="space-y-6">
        <EmptyState
          icon={Package}
          title={t('empty_stores_title')}
          description={manage ? t('empty_stores_manage') : t('empty_stores_read')}
          action={(
            <div className="flex flex-col items-center gap-3">
              {manage && <Button type="button" onClick={() => open('stores')}>{t('stores_manage')}</Button>}
              <StoresHelp trigger="link" />
            </div>
          )}
        />
        <Sheet open={sheet === 'stores'} onOpenChange={next => !next && setSheet(null)}>
          <SheetContent className="
            w-full overflow-y-auto
            sm:max-w-md
          "
          >
            {props.saveStore && <StoresForm stores={view.stores} property={props.property} save={props.saveStore} onSaved={() => router.refresh()} />}
          </SheetContent>
        </Sheet>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center gap-2">
        {props.issue && <Button type="button" onClick={() => open('issue')}>{t('issue')}</Button>}
        {props.transfer && activeStores.length > 1 && <Button type="button" variant="outline" onClick={() => open('transfer')}>{t('transfer')}</Button>}
        {props.waste && <Button type="button" variant="outline" onClick={() => open('waste')}>{t('waste')}</Button>}
        {props.return && view.returnable.length > 0 && <Button type="button" variant="outline" onClick={() => open('return')}>{t('return')}</Button>}
        {props.canCount && <Button type="button" variant="outline" onClick={() => open('count')}>{t('count')}</Button>}
        {manage && (
          <div className="
            flex flex-wrap gap-2
            sm:ml-auto
          "
          >
            <Button type="button" variant="ghost" onClick={() => open('item')}>
              <Plus aria-hidden="true" />
              {t('item_new')}
            </Button>
            {props.opening && <Button type="button" variant="ghost" onClick={() => open('opening')}>{t('opening')}</Button>}
            <Button type="button" variant="ghost" onClick={() => open('stores')}>{t('stores_manage')}</Button>
          </div>
        )}
        <nav
          aria-label={t('more_label')}
          className={cn('flex flex-wrap gap-x-4 text-sm', !manage && `
            sm:ml-auto
          `)}
        >
          {props.canRequests && (
            <Link
              href={`${props.base}/requests`}
              className="
                text-muted-foreground underline-offset-4
                hover:text-foreground hover:underline
                focus-visible:underline
              "
            >
              {t('requests_link')}
            </Link>
          )}
          <Link
            href={`${props.base}/recipes`}
            className="
              text-muted-foreground underline-offset-4
              hover:text-foreground hover:underline
              focus-visible:underline
            "
          >
            {t('recipes_link')}
          </Link>
        </nav>
        {notice && (
          <p
            role="status"
            className="w-full text-sm text-muted-foreground"
          >
            {notice}
          </p>
        )}
      </div>

      <StatStrip
        label={t('stats_label')}
        stats={[
          { label: t('stat_value'), value: money(totalValue), hint: filter === 'all' ? t('stat_value_hint_all') : t('stat_value_hint_store') },
          { label: t('stat_items'), value: digits(String(inView.filter(item => quantityIn(item) > 0n).length)), hint: t('stat_items_hint') },
          { label: t('stat_low'), value: (
            <span className={cn(low.length > 0 && `text-signal-warn`)}>
              {digits(String(low.length))}
            </span>
          ), hint: low.length > 0 ? t('stat_low_hint_some') : t('stat_low_hint_none') },
          { label: t('stat_stores'), value: digits(String(activeStores.length)), hint: t('stat_stores_hint') },
        ]}
      />

      <section aria-labelledby="stock-heading" className="space-y-3">
        <h2 id="stock-heading" className="text-sm font-medium">{t('stock_heading')}</h2>
        {inView.length > 0 && (
          <p className="text-xs text-muted-foreground">
            <span className="num text-foreground">{digits(String(stocked.length))}</span>
            {` ${t('summary_in')} · `}
            <span className={cn('num', lowOnlyCount > 0
              ? 'text-signal-warn'
              : `text-foreground`)}
            >
              {digits(String(lowOnlyCount))}
            </span>
            {` ${t('summary_low')} · `}
            <span className={cn('num', out.length > 0
              ? 'text-signal-danger'
              : `text-foreground`)}
            >
              {digits(String(out.length))}
            </span>
            {` ${t('summary_out')}`}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          {view.items.length > 0 && (
            <div className="
              flex w-full min-w-0 items-center gap-3
              sm:w-auto sm:flex-1
            "
            >
              <div className="
                relative w-full
                sm:max-w-xs
              "
              >
                <Search
                  aria-hidden="true"
                  className="
                    pointer-events-none absolute top-1/2 left-2.5 size-4
                    -translate-y-1/2 text-muted-foreground
                  "
                />
                <input
                  ref={searchRef}
                  type="search"
                  aria-label={t('search_label')}
                  aria-keyshortcuts="/"
                  aria-controls="stock-table"
                  placeholder={t('search_placeholder')}
                  autoComplete="off"
                  spellCheck={false}
                  value={query}
                  onChange={e => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && query !== '') {
                      e.preventDefault();
                      setQuery('');
                    }
                  }}
                  className="
                    peer h-9 w-full rounded-md border border-input bg-card pr-9
                    pl-8 text-sm outline-none
                    placeholder:text-muted-foreground
                    focus-visible:border-ring focus-visible:ring-[3px]
                    focus-visible:ring-ring/50
                    [&::-webkit-search-cancel-button]:hidden
                  "
                />
                {query === ''
                  ? (
                      <kbd
                        aria-hidden="true"
                        className="
                          pointer-events-none absolute top-1/2 right-2 hidden
                          -translate-y-1/2 rounded-sm border px-1.5 num text-xs
                          text-muted-foreground
                          peer-focus:hidden
                          sm:block
                        "
                      >
                        /
                      </kbd>
                    )
                  : (
                      <button
                        type="button"
                        aria-label={t('search_clear')}
                        onClick={() => {
                          setQuery('');
                          searchRef.current?.focus();
                        }}
                        className="
                          absolute top-1/2 right-1.5 flex size-6
                          -translate-y-1/2 items-center justify-center
                          rounded-sm text-muted-foreground
                          hover:bg-accent hover:text-foreground
                          focus-visible:ring-2 focus-visible:ring-ring
                          focus-visible:outline-none
                        "
                      >
                        <X aria-hidden="true" className="size-4" />
                      </button>
                    )}
              </div>
              {found && (
                <p
                  role="status"
                  className="shrink-0 num text-xs text-muted-foreground"
                >
                  {t('search_count', { shown: digits(String(shown.length)), total: digits(String(listed.length)) })}
                </p>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            {needs.length > 0 && (
              <label className="
                flex cursor-pointer items-center gap-2 rounded-md border
                border-signal-warn/40 bg-signal-warn/10 px-3 py-1.5 text-sm
                text-signal-warn
                has-focus-visible:ring-2 has-focus-visible:ring-ring
              "
              >
                <input type="checkbox" className="size-4 accent-signal-warn" checked={lowOnly} onChange={e => setLowOnly(e.target.checked)} />
                <TriangleAlert aria-hidden="true" className="size-4" />
                {t('low_only', { count: digits(String(needs.length)) })}
              </label>
            )}
            {view.stores.length > 1 && (
              <div
                role="radiogroup"
                aria-label={t('filter_label')}
                className="flex flex-wrap gap-1 rounded-md border p-1 text-sm"
              >
                {[{ id: 'all', label: t('filter_all') }, ...view.stores.map(s => ({ id: s.id, label: nameOf(s) }))].map(option => (
                  <label
                    key={option.id}
                    className="
                      cursor-pointer rounded-sm px-3 py-1
                      has-checked:bg-primary has-checked:text-primary-foreground
                      has-focus-visible:ring-2 has-focus-visible:ring-ring
                    "
                  >
                    <input
                      type="radio"
                      name="store-filter"
                      value={option.id}
                      checked={filter === option.id}
                      onChange={() => setFilter(option.id)}
                      className="sr-only"
                    />
                    {option.label}
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>
        {view.items.length === 0
          ? (
              <EmptyState
                icon={ClipboardList}
                title={t('empty_items_title')}
                description={manage ? t('empty_items_manage') : t('empty_items_read')}
                action={manage ? <Button type="button" onClick={() => open('item')}>{t('item_new')}</Button> : undefined}
              />
            )
          : filterStore && inView.length === 0
            ? (
                <EmptyState
                  icon={Package}
                  title={t('empty_store_title', { store: nameOf(filterStore) })}
                  description={t('empty_store_text', { opening: t('opening'), transfer: t('transfer') })}
                  action={props.opening ? <Button type="button" variant="outline" onClick={() => open('opening')}>{t('opening')}</Button> : undefined}
                />
              )
            : (
                <div className="overflow-x-auto rounded-md border bg-card">
                  <table id="stock-table" className="w-full text-sm">
                    <thead className="border-b text-left text-muted-foreground">
                      <tr>
                        <th scope="col" className={th}>{t('col_item')}</th>
                        <th scope="col" className={cn(th, 'text-right')}>{t('col_on_hand')}</th>
                        <th scope="col" className={cn(th, hideMd, 'text-right')}>{t('col_average')}</th>
                        <th scope="col" className={cn(th, 'text-right')}>{t('col_value')}</th>
                        <th scope="col" className={cn(th, hideSm, 'text-right')}>{t('col_reorder')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {found && shown.length === 0 && (
                        <tr>
                          <td
                            colSpan={5}
                            className="
                              px-4 py-8 text-center text-muted-foreground
                            "
                          >
                            {t('search_none', { query: typed })}
                            {' '}
                            <button
                              type="button"
                              className="
                                text-foreground underline underline-offset-4
                              "
                              onClick={() => setQuery('')}
                            >
                              {t('search_clear')}
                            </button>
                          </td>
                        </tr>
                      )}
                      {shown.map((item) => {
                        const quantity = quantityIn(item);
                        const value = valueIn(item);
                        const average = averageCost({ quantityMilli: quantity, valueMinor: value });
                        const empty = isOut(item);
                        return (
                          <tr
                            key={item.id}
                            className={cn(empty
                              ? `
                                bg-signal-danger/10
                                hover:bg-signal-danger/15
                              `
                              : item.low
                                ? `
                                  bg-signal-warn/10
                                  hover:bg-signal-warn/15
                                `
                                : `hover:bg-muted/40`, !item.isActive && `
                                  text-muted-foreground
                                `)}
                          >
                            <td className="px-4 py-2">
                              <Link
                                href={`${props.base}?item=${item.id}`}
                                scroll={false}
                                className="
                                  font-medium underline-offset-4
                                  hover:underline
                                  focus-visible:underline
                                  focus-visible:outline-none
                                "
                              >
                                {nameOf(item)}
                              </Link>
                              {empty && (
                                <span className="
                                  ml-2 inline-flex items-center gap-1
                                  rounded-full border border-signal-danger/40
                                  bg-signal-danger/10 px-2 py-px align-middle
                                  text-xs font-medium whitespace-nowrap
                                  text-signal-danger
                                "
                                >
                                  <CircleAlert
                                    aria-hidden="true"
                                    className="size-3"
                                  />
                                  {t('out')}
                                </span>
                              )}
                              {item.low && !empty && (
                                <span className="
                                  ml-2 inline-flex items-center gap-1
                                  rounded-full border border-signal-warn/40
                                  bg-signal-warn/10 px-2 py-px align-middle
                                  text-xs font-medium whitespace-nowrap
                                  text-signal-warn
                                "
                                >
                                  <TriangleAlert
                                    aria-hidden="true"
                                    className="size-3"
                                  />
                                  {t('low')}
                                </span>
                              )}
                              <span className="
                                block text-xs text-muted-foreground
                              "
                              >
                                {nameOf({ name: item.category, nameNe: item.categoryNe })}
                                {!item.isActive && ` · ${t('switched_off')}`}
                              </span>
                            </td>
                            <td className="
                              px-4 py-2 text-right num whitespace-nowrap
                            "
                            >
                              {item.held.length === 0
                                ? (
                                    <span className="
                                      font-sans text-xs text-muted-foreground
                                    "
                                    >
                                      {t('not_stocked')}
                                    </span>
                                  )
                                : (
                                    <>
                                      <span className={cn(empty
                                        ? `font-semibold text-signal-danger`
                                        : item.low && `
                                          font-semibold text-signal-warn
                                        `)}
                                      >
                                        {digits(fromMilli(quantity))}
                                      </span>
                                      {' '}
                                      <span className="text-muted-foreground">{unit(item.unit)}</span>
                                    </>
                                  )}
                            </td>
                            <td className={cn(`
                              px-4 py-2 text-right num whitespace-nowrap
                              text-muted-foreground
                            `, hideMd)}
                            >
                              {average === null ? '—' : money(average)}
                            </td>
                            <td className="
                              px-4 py-2 text-right num whitespace-nowrap
                            "
                            >
                              {item.held.length === 0
                                ? (
                                    <span className="text-muted-foreground">
                                      —
                                    </span>
                                  )
                                : money(value)}
                            </td>
                            <td className={cn(`
                              px-4 py-2 text-right num whitespace-nowrap
                              text-muted-foreground
                            `, hideSm)}
                            >
                              {item.reorderLevel === '0' ? '—' : digits(item.reorderLevel)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
      </section>

      <section aria-labelledby="counts-heading" className="space-y-3">
        <h2 id="counts-heading" className="text-sm font-medium">{t('counts_heading')}</h2>
        {view.counts.length === 0
          ? <p className="text-sm text-muted-foreground">{t('counts_none')}</p>
          : (
              <div className="overflow-x-auto rounded-md border bg-card">
                <table className="w-full text-sm">
                  <thead className="border-b text-left text-muted-foreground">
                    <tr>
                      <th scope="col" className={th}>{t('col_date')}</th>
                      <th scope="col" className={th}>{t('col_store')}</th>
                      <th scope="col" className={cn(th, hideSm, 'text-right')}>{t('col_lines')}</th>
                      <th scope="col" className={cn(th, 'text-right')}>{t('col_difference')}</th>
                      <th scope="col" className={cn(th, hideSm)}>{t('col_by')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {view.counts.map((c) => {
                      const difference = BigInt(c.differenceMinor);
                      return (
                        <tr key={c.id}>
                          <td className="px-4 py-2 num whitespace-nowrap">
                            {formatAd(c.businessDate, locale)}
                            {c.reason && (
                              <span className="
                                block font-sans text-xs text-muted-foreground
                              "
                              >
                                {c.reason}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2">{c.store}</td>
                          <td className={cn('px-4 py-2 text-right num', hideSm)}>{digits(String(c.lines))}</td>
                          <td className={cn(`
                            px-4 py-2 text-right num whitespace-nowrap
                          `, difference < 0n && `text-destructive`, difference === 0n && `
                            text-muted-foreground
                          `)}
                          >
                            {difference === 0n ? t('count_matched') : `${difference > 0n ? '+' : '−'}${money(difference < 0n ? -difference : difference)}`}
                          </td>
                          <td className={cn('px-4 py-2 text-muted-foreground', hideSm)}>{c.countedBy}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
      </section>

      <Sheet open={sheet !== null} onOpenChange={next => !next && setSheet(null)}>
        <SheetContent className={cn('w-full overflow-y-auto', sheet === 'issue' || sheet === 'return' || sheet === 'transfer' || sheet === 'waste' || sheet === 'opening'
          ? `sm:max-w-lg`
          : `sm:max-w-md`)}
        >
          {sheet === 'item' && props.saveItem && (
            <ItemForm
              item={editing}
              categories={view.categories}
              property={props.property}
              save={props.saveItem}
              submissionKey={submissionKey}
              onDone={() => done(editing ? t('item_saved') : t('item_added'))}
            />
          )}
          {sheet === 'stores' && props.saveStore && <StoresForm stores={view.stores} property={props.property} save={props.saveStore} onSaved={() => router.refresh()} />}
          {sheet === 'count' && (
            <div className="flex min-h-full flex-col">
              <SheetHeader className="px-5 pt-5">
                <SheetTitle>{t('count_title')}</SheetTitle>
                <SheetDescription>{t('count_pick')}</SheetDescription>
              </SheetHeader>
              <ul className="mx-5 my-4 divide-y rounded-md border">
                {activeStores.map(s => (
                  <li key={s.id}>
                    <Link
                      href={`${props.base}/count?store=${s.id}`}
                      className="
                        flex items-center justify-between px-4 py-3 text-sm
                        hover:bg-muted/40
                        focus-visible:bg-muted/40 focus-visible:outline-none
                      "
                    >
                      {nameOf(s)}
                      <span aria-hidden="true" className="text-muted-foreground">→</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {(sheet === 'issue' || sheet === 'return' || sheet === 'transfer' || sheet === 'waste' || sheet === 'opening') && (
            <MoveForm
              kind={sheet}
              view={view}
              initialStoreId={filter === 'all' ? null : filter}
              currency={props.currency}
              property={props.property}
              save={props[sheet]!}
              submissionKey={submissionKey}
              onDone={value => done(sheet === 'transfer' ? t('transfer_done') : t(`${sheet}_done`, { value: money(value) }))}
            />
          )}
        </SheetContent>
      </Sheet>

      <Sheet open={inspected !== null} onOpenChange={next => !next && router.push(props.base, { scroll: false })}>
        <SheetContent className="
          w-full overflow-y-auto
          sm:max-w-lg
        "
        >
          {inspected && (
            <div className="flex min-h-full flex-col">
              <SheetHeader className="px-5 pt-5">
                <SheetTitle>{nameOf(inspected)}</SheetTitle>
                <SheetDescription>
                  {t('item_summary', { quantity: digits(inspected.quantity), unit: unit(inspected.unit), value: money(inspected.valueMinor) })}
                </SheetDescription>
              </SheetHeader>
              <div className="flex-1 space-y-4 px-5 py-4">
                {inspected.held.length > 1 && (
                  <ul className="divide-y rounded-md border text-sm">
                    {inspected.held.map(h => (
                      <li
                        key={h.storeId}
                        className="flex justify-between px-3 py-2"
                      >
                        <span>{nameOf(view.stores.find(s => s.id === h.storeId) ?? { name: '', nameNe: null })}</span>
                        <span className={cn('num', h.quantity === '0' && `
                          font-semibold text-signal-danger
                        `)}
                        >
                          {`${digits(h.quantity)} ${unit(inspected.unit)}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {props.saveItem && (
                  <Button type="button" variant="outline" size="sm" onClick={() => open('item', inspected)}>{t('item_edit')}</Button>
                )}
                <h3 className="text-sm font-medium">{t('movements_heading')}</h3>
                {view.movements!.rows.length === 0
                  ? <p className="text-sm text-muted-foreground">{t('movements_none')}</p>
                  : (
                      <ol className="divide-y rounded-md border text-sm">
                        {view.movements!.rows.map(m => (
                          <li
                            key={m.id}
                            className="
                              grid grid-cols-[1fr_auto] gap-x-3 px-3 py-2
                            "
                          >
                            <span>
                              {m.kind === 'issue' && m.department
                                ? t('movement_issue_to', { department: t(`department_${m.department}`) })
                                : m.kind === 'issue_return' && m.department
                                  ? t('movement_issue_return_from', { department: t(`department_${m.department}`) })
                                  : t(`movement_${m.kind}`)}
                              <span className="
                                block text-xs text-muted-foreground
                              "
                              >
                                {[formatAd(m.businessDate, locale), m.store, m.by, m.reason].filter(Boolean).join(' · ')}
                              </span>
                            </span>
                            <span className="text-right num whitespace-nowrap">
                              <span>
                                {digits(m.quantity.startsWith('-') ? `−${m.quantity.slice(1)}` : `+${m.quantity}`)}
                              </span>
                              <span className="
                                block text-xs text-muted-foreground
                              "
                              >
                                {t('movement_balance', { quantity: digits(m.balance) })}
                              </span>
                            </span>
                          </li>
                        ))}
                      </ol>
                    )}
              </div>
            </div>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function SheetForm(props: { title: string; description: string; submit: string; pending: boolean; message: string | null; onSubmit: () => void; children: React.ReactNode }) {
  const t = useTranslations('Stores');
  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        props.onSubmit();
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{props.title}</SheetTitle>
        <SheetDescription>{props.description}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">{props.children}</div>
      <SheetFooter className="border-t px-5 py-4">
        {props.message && <p role="alert" className="text-sm text-destructive">{props.message}</p>}
        <Button type="submit" pending={props.pending}>{props.pending ? t('saving') : props.submit}</Button>
      </SheetFooter>
    </form>
  );
}

/** A stock item: its names, unit, the expense category its use is charged to, and its reorder level. */
function ItemForm(props: {
  item: StockItemRow | null;
  categories: StoresView['categories'];
  property: { propertySlug: string; propertyId: string };
  save: PropertyAction;
  submissionKey: string;
  onDone: () => void;
}) {
  const t = useTranslations('Stores');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { item } = props;
  const [values, setValues] = useState({
    name: item?.name ?? '',
    nameNe: item?.nameNe ?? '',
    unit: (item?.unit ?? 'kg') as StockUnit,
    expenseCategoryId: item?.expenseCategoryId ?? props.categories[0]?.id ?? '',
    reorderLevel: item && item.reorderLevel !== '0' ? item.reorderLevel : '',
    isActive: item?.isActive ?? true,
  });
  const form = useActionForm(
    SaveStockItemInput,
    input => props.save({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(),
    {
      explain: (field, reason) => ({
        name: reason === 'taken' ? t('error_item_taken') : t('error_name'),
        nameNe: t('error_name'),
        unit: reason === 'moved' ? t('error_unit_moved') : undefined,
        expenseCategoryId: t('error_category'),
        reorderLevel: t('error_quantity'),
      } as Record<string, string | undefined>)[field],
    },
  );
  const set = (key: 'name' | 'nameNe' | 'reorderLevel') => (e: React.ChangeEvent<HTMLInputElement>) => setValues(v => ({ ...v, [key]: e.target.value }));

  return (
    <SheetForm
      title={item ? t('item_edit_title', { name: item.name }) : t('item_new')}
      description={t('item_description')}
      submit={item ? t('save') : t('item_add')}
      pending={form.pending}
      message={form.message}
      onSubmit={() => form.submit({ id: item?.id ?? null, ...values })}
    >
      <Field id="i-name" label={t('name')} error={form.fieldErrors.name} required>
        <Input id="i-name" autoFocus value={values.name} aria-required="true" onChange={set('name')} {...describedBy('i-name', form.fieldErrors.name)} />
      </Field>
      <Field id="i-name-ne" label={t('name_ne')} error={form.fieldErrors.nameNe}>
        <Input id="i-name-ne" lang="ne" value={values.nameNe} onChange={set('nameNe')} {...describedBy('i-name-ne', form.fieldErrors.nameNe)} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field id="i-unit" label={t('unit')} error={form.fieldErrors.unit}>
          <select id="i-unit" className={selectClass} value={values.unit} onChange={e => setValues(v => ({ ...v, unit: e.target.value as StockUnit }))} {...describedBy('i-unit', form.fieldErrors.unit)}>
            {STOCK_UNITS.map(u => <option key={u} value={u}>{t(`unit_${u}`)}</option>)}
          </select>
        </Field>
        <Field id="i-reorder" label={t('reorder_level')} hint={t('reorder_hint')} error={form.fieldErrors.reorderLevel}>
          <Input id="i-reorder" inputMode="decimal" className="num" value={values.reorderLevel} onChange={set('reorderLevel')} {...describedBy('i-reorder', form.fieldErrors.reorderLevel, true)} />
        </Field>
      </div>
      <Field id="i-category" label={t('category')} hint={t('category_hint')} error={form.fieldErrors.expenseCategoryId} required>
        <select id="i-category" className={selectClass} value={values.expenseCategoryId} aria-required="true" onChange={e => setValues(v => ({ ...v, expenseCategoryId: e.target.value }))} {...describedBy('i-category', form.fieldErrors.expenseCategoryId, true)}>
          {props.categories.map(c => <option key={c.id} value={c.id}>{locale === 'ne' && c.nameNe ? c.nameNe : c.name}</option>)}
        </select>
      </Field>
      {item && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-primary" checked={values.isActive} onChange={e => setValues(v => ({ ...v, isActive: e.target.checked }))} />
          {t('active')}
        </label>
      )}
    </SheetForm>
  );
}

/** The stores themselves: rename or switch one off (not while it holds stock), or add one. */
function StoresForm(props: { stores: StoresView['stores']; property: { propertySlug: string; propertyId: string }; save: PropertyAction; onSaved: () => void }) {
  const t = useTranslations('Stores');
  return (
    <div className="flex min-h-full flex-col">
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('stores_manage')}</SheetTitle>
        <SheetDescription>{t('stores_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-3 px-5 py-4">
        {props.stores.map(s => <StoreRowForm key={`${s.id}:${s.name}:${s.isActive}`} store={s} property={props.property} save={props.save} onSaved={props.onSaved} />)}
        <StoreRowForm key={`new:${props.stores.length}`} store={null} property={props.property} save={props.save} onSaved={props.onSaved} />
      </div>
    </div>
  );
}

function StoreRowForm(props: { store: StoresView['stores'][number] | null; property: { propertySlug: string; propertyId: string }; save: PropertyAction; onSaved: () => void }) {
  const t = useTranslations('Stores');
  const { store } = props;
  const [values, setValues] = useState({ name: store?.name ?? '', nameNe: store?.nameNe ?? '', isActive: store?.isActive ?? true });
  const [key, setKey] = useState(() => crypto.randomUUID());
  const form = useActionForm(
    SaveStoreInput,
    input => props.save({ ...props.property, input, idempotencyKey: key }),
    () => {
      setKey(crypto.randomUUID());
      props.onSaved();
    },
    { explain: (field, reason) => (field === 'isActive' ? t('error_store_holds') : reason === 'taken' ? t('error_store_taken') : t('error_name')) },
  );
  const id = store?.id ?? 'new';
  const changed = !store || values.name !== store.name || values.nameNe !== (store.nameNe ?? '') || values.isActive !== store.isActive;
  const error = form.fieldErrors.name ?? form.fieldErrors.isActive ?? form.fieldErrors.nameNe;

  return (
    <form
      noValidate
      aria-label={store ? store.name : t('store_new')}
      className={cn('space-y-2 rounded-md border p-3', !store && 'border-dashed')}
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ id: store?.id ?? null, ...values });
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <Label
            htmlFor={`s-${id}-name`}
            className="text-xs text-muted-foreground"
          >
            {store ? t('name') : t('store_new')}
          </Label>
          <Input id={`s-${id}-name`} value={values.name} placeholder={store ? undefined : t('store_placeholder')} onChange={e => setValues(v => ({ ...v, name: e.target.value }))} {...describedBy(`s-${id}-name`, error)} />
        </div>
        <div className="space-y-1">
          <Label
            htmlFor={`s-${id}-ne`}
            className="text-xs text-muted-foreground"
          >
            {t('name_ne')}
          </Label>
          <Input id={`s-${id}-ne`} lang="ne" value={values.nameNe} onChange={e => setValues(v => ({ ...v, nameNe: e.target.value }))} />
        </div>
      </div>
      {error && (
        <p
          id={`s-${id}-name-error`}
          className="text-xs text-destructive"
        >
          {error}
        </p>
      )}
      <div className="flex items-center justify-between gap-2">
        {store
          ? (
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4 accent-primary" checked={values.isActive} onChange={e => setValues(v => ({ ...v, isActive: e.target.checked }))} />
                {t('active')}
              </label>
            )
          : <span />}
        <Button type="submit" size="sm" variant={store ? 'outline' : 'default'} disabled={!changed || values.name.trim() === ''} pending={form.pending}>
          {store ? t('save') : t('store_add')}
        </Button>
      </div>
    </form>
  );
}

type LineDraft = { key: string; itemId: string; quantity: string; unitCost: string };

/**
 * Issue, transfer, waste or opening stock: a store (two for a transfer), what the movement needs (the
 * department, a reason, a unit cost), and lines of item and quantity with what the store holds beside each.
 */
function MoveForm(props: {
  kind: Move;
  view: StoresView;
  /** The store the page is filtered to, picked first. */
  initialStoreId: string | null;
  currency: string;
  property: { propertySlug: string; propertyId: string };
  save: PropertyAction;
  submissionKey: string;
  onDone: (valueMinor: string) => void;
}) {
  const t = useTranslations('Stores');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { view, kind } = props;
  const stores = view.stores.filter(s => s.isActive);
  const nameOf = (row: { name: string; nameNe: string | null }) => (locale === 'ne' && row.nameNe ? row.nameNe : row.name);
  // A return starts in a store some department can give something back to
  const first = stores.find(s => s.id === props.initialStoreId && (kind !== 'return' || view.returnable.some(r => r.storeId === s.id)))
    ?? (kind === 'return' ? stores.find(s => view.returnable.some(r => r.storeId === s.id)) : undefined)
    ?? stores[0];
  const [storeId, setStoreId] = useState(first?.id ?? '');
  const [toStoreId, setToStoreId] = useState(stores.find(s => s.id !== first?.id)?.id ?? '');
  const [department, setDepartment] = useState<StockDepartment>(() =>
    kind === 'return' ? (view.returnable.find(r => r.storeId === first?.id)?.department ?? 'kitchen') : 'kitchen');
  const [text, setText] = useState('');
  const blank = (): LineDraft => ({ key: crypto.randomUUID(), itemId: '', quantity: '', unitCost: '' });
  const [lines, setLines] = useState<LineDraft[]>(() => [blank()]);
  const heldIn = (itemId: string) => view.items.find(i => i.id === itemId)?.held.find(h => h.storeId === storeId)?.quantity ?? '0';
  const returnableOf = (itemId: string) => view.returnable.find(r => r.storeId === storeId && r.department === department && r.itemId === itemId)?.quantity ?? '0';
  // Out of a store: only what it holds; back into one: what the department took from it; opening stock: any active item
  const choices = kind === 'opening'
    ? view.items.filter(i => i.isActive)
    : kind === 'return'
      ? view.items.filter(i => view.returnable.some(r => r.storeId === storeId && r.department === department && r.itemId === i.id))
      : view.items.filter(i => i.held.some(h => h.storeId === storeId && h.quantity !== '0'));
  const digitsOf = (quantity: string) => (locale === 'ne' ? toDevanagariDigits(quantity) : quantity);
  const lineHint = (item: { id: string; unit: StockUnit }) => kind === 'return'
    ? t('can_return', { department: t(`department_${department}`), quantity: digitsOf(returnableOf(item.id)), unit: t(`unit_${item.unit}`) })
    : t('holds', { quantity: digitsOf(heldIn(item.id)), unit: t(`unit_${item.unit}`) });
  const schema = { issue: IssueStockInput, return: ReturnStockInput, transfer: TransferStockInput, waste: WasteStockInput, opening: OpeningStockInput }[kind];
  const form = useActionForm(
    schema as typeof IssueStockInput,
    input => props.save({ ...props.property, input, idempotencyKey: props.submissionKey }),
    result => props.onDone((result.data as { valueMinor?: string }).valueMinor ?? '0'),
    {
      detailKeys: ['accounts'],
      explain: (field, reason, detail) => {
        if (field.endsWith('.quantity')) {
          return reason === 'over_balance'
            ? t('error_over_balance', { held: detail[field]?.[1] ?? '0' })
            : reason === 'over_returnable'
              ? t('error_over_returnable', { quantity: detail[field]?.[1] ?? '0' })
              : reason === 'not_issued' ? t('error_not_issued') : t('error_quantity');
        }
        if (field.endsWith('.unitCost')) {
          return reason === 'decimals' ? t('error_decimals', { currency: props.currency, digits: minorDigits(props.currency) }) : t('error_cost');
        }
        if (field.endsWith('.itemId')) {
          return t('error_item');
        }
        return ({
          lines: t('error_lines'),
          reason: t('error_reason'),
          toStoreId: t('error_to_store'),
          storeId: t('error_store'),
          fromStoreId: t('error_store'),
        } as Record<string, string>)[field];
      },
      summary: fieldErrors => (fieldErrors.accounts ? t('error_accounts', { code: fieldErrors.accounts[1] ?? '1300' }) : undefined),
    },
  );
  const err = form.fieldErrors;
  const update = (key: string, patch: Partial<LineDraft>) => setLines(all => all.map(l => (l.key === key ? { ...l, ...patch } : l)));
  const used = new Set(lines.map(l => l.itemId));
  const submit = () => {
    const picked = lines.filter(l => l.itemId !== '' || l.quantity !== '');
    const payload = kind === 'opening'
      ? picked.map(l => ({ itemId: l.itemId, quantity: l.quantity, unitCost: l.unitCost }))
      : picked.map(l => ({ itemId: l.itemId, quantity: l.quantity }));
    const input = kind === 'issue' || kind === 'return'
      ? { storeId, department, note: text, lines: payload }
      : kind === 'transfer'
        ? { fromStoreId: storeId, toStoreId, note: text, lines: payload }
        : kind === 'waste'
          ? { storeId, reason: text, lines: payload }
          : { storeId, note: text, lines: payload };
    form.submit(input as never);
  };

  return (
    <SheetForm
      title={t(`${kind}_title`)}
      description={t(`${kind}_description`)}
      submit={t(`${kind}_save`)}
      pending={form.pending}
      message={form.message}
      onSubmit={submit}
    >
      <div className={cn('grid gap-3', kind === 'transfer' || kind === 'issue' || kind === 'return'
        ? `grid-cols-2`
        : '')}
      >
        <Field id="m-store" label={kind === 'transfer' ? t('from_store') : kind === 'opening' || kind === 'return' ? t('into_store') : t('store')} error={err.storeId ?? err.fromStoreId}>
          <select
            id="m-store"
            className={selectClass}
            value={storeId}
            onChange={(e) => {
              setStoreId(e.target.value);
              if (kind !== 'opening') {
                setLines([blank()]);
              }
            }}
            {...describedBy('m-store', err.storeId ?? err.fromStoreId)}
          >
            {stores.map(s => <option key={s.id} value={s.id}>{nameOf(s)}</option>)}
          </select>
        </Field>
        {kind === 'transfer' && (
          <Field id="m-to" label={t('to_store')} error={err.toStoreId}>
            <select id="m-to" className={selectClass} value={toStoreId} onChange={e => setToStoreId(e.target.value)} {...describedBy('m-to', err.toStoreId)}>
              {stores.filter(s => s.id !== storeId).map(s => <option key={s.id} value={s.id}>{nameOf(s)}</option>)}
            </select>
          </Field>
        )}
        {(kind === 'issue' || kind === 'return') && (
          <Field id="m-dept" label={kind === 'return' ? t('return_from') : t('department')}>
            <select
              id="m-dept"
              className={selectClass}
              value={department}
              onChange={(e) => {
                setDepartment(e.target.value as StockDepartment);
                if (kind === 'return') {
                  setLines([blank()]);
                }
              }}
            >
              {STOCK_DEPARTMENTS.map(d => <option key={d} value={d}>{t(`department_${d}`)}</option>)}
            </select>
          </Field>
        )}
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t('lines')}</legend>
        {err.lines && <p className="text-xs text-destructive">{err.lines}</p>}
        {choices.length === 0
          ? (
              <p className="
                rounded-md border border-dashed px-3 py-4 text-center text-sm
                text-muted-foreground
              "
              >
                {kind === 'opening' ? t('no_items') : kind === 'return' ? t('return_none', { department: t(`department_${department}`) }) : t('store_empty')}
              </p>
            )
          : (
              <ol className="space-y-2">
                {lines.map((line, index) => {
                  const item = view.items.find(i => i.id === line.itemId);
                  const at = (name: string) => err[`lines.${index}.${name}`];
                  const lineError = at('itemId') ?? at('quantity') ?? at('unitCost');
                  return (
                    <li key={line.key} className="space-y-1">
                      <div className={cn('grid items-end gap-2', kind === 'opening'
                        ? `grid-cols-[1fr_7rem_6rem_auto]`
                        : `grid-cols-[1fr_7rem_auto]`)}
                      >
                        <div className="space-y-1">
                          <Label
                            htmlFor={`m-${index}-item`}
                            className={cn(index > 0 && `sr-only`)}
                          >
                            {t('item')}
                          </Label>
                          <SearchSelect
                            id={`m-${index}-item`}
                            value={line.itemId}
                            placeholder={t('item_pick')}
                            aria-invalid={at('itemId') ? true : undefined}
                            onChange={itemId => update(line.key, { itemId })}
                            options={choices.filter(i => i.id === line.itemId || !used.has(i.id)).map(i => ({
                              value: i.id,
                              label: nameOf(i),
                              keywords: [i.name, i.nameNe, i.category],
                              hint: kind === 'opening' ? t(`unit_${i.unit}`) : lineHint(i),
                            }))}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label
                            htmlFor={`m-${index}-qty`}
                            className={cn(index > 0 && `sr-only`)}
                          >
                            {t('quantity')}
                          </Label>
                          <QuantityInput
                            id={`m-${index}-qty`}
                            label={item ? t('quantity_in', { unit: t(`unit_${item.unit}`) }) : t('quantity')}
                            unit={item ? t(`unit_${item.unit}`) : null}
                            value={line.quantity}
                            invalid={Boolean(at('quantity'))}
                            describedBy={lineError ? `m-${index}-error` : item && kind !== 'opening' ? `m-${index}-held` : undefined}
                            onChange={quantity => update(line.key, { quantity })}
                          />
                        </div>
                        {kind === 'opening' && (
                          <div className="space-y-1">
                            <Label
                              htmlFor={`m-${index}-cost`}
                              className={cn(index > 0 && `sr-only`)}
                            >
                              {t('unit_cost', { currency: props.currency })}
                            </Label>
                            <Input
                              id={`m-${index}-cost`}
                              inputMode="decimal"
                              className="num"
                              value={line.unitCost}
                              aria-invalid={at('unitCost') ? true : undefined}
                              onChange={e => update(line.key, { unitCost: e.target.value })}
                            />
                          </div>
                        )}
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
                      </div>
                      {lineError
                        ? (
                            <p
                              id={`m-${index}-error`}
                              className="text-xs text-destructive"
                            >
                              {lineError}
                            </p>
                          )
                        : item && kind !== 'opening' && (
                          <p
                            id={`m-${index}-held`}
                            className="text-xs text-muted-foreground"
                          >
                            {lineHint(item)}
                          </p>
                        )}
                    </li>
                  );
                })}
              </ol>
            )}
        {choices.length > lines.length && (
          <Button type="button" size="sm" variant="outline" onClick={() => setLines(all => [...all, blank()])}>
            <Plus aria-hidden="true" />
            {t('line_add')}
          </Button>
        )}
      </fieldset>

      {kind === 'waste'
        ? (
            <Field id="m-text" label={t('reason')} hint={t('waste_reason_hint')} error={err.reason} required>
              <Input id="m-text" value={text} aria-required="true" onChange={e => setText(e.target.value)} {...describedBy('m-text', err.reason, true)} />
            </Field>
          )
        : (
            <div className="space-y-1.5">
              <Label htmlFor="m-text">{t('note')}</Label>
              <textarea id="m-text" rows={2} className={textareaClass} value={text} onChange={e => setText(e.target.value)} />
            </div>
          )}
      <p className="text-xs text-muted-foreground">{t(`${kind}_footnote`, { count: formatCount(lines.length, locale) })}</p>
    </SheetForm>
  );
}
