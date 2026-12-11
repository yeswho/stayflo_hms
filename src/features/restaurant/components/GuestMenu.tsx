'use client';

import type { GuestMenu as GuestMenuData, GuestTaxView, StayOrderView } from '../queries';
import type { GuestAction, GuestActions } from './types';
import { Minus, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatMoney, percentOf } from '@/utils/money';
import { toDevanagariDigits } from '@/utils/nepali-date';

type Locale = 'en' | 'ne';

/** Basis points as a percentage without trailing zeros: 1000 → 10%, 1250 → 12.5%. */
function percent(bps: number, locale: Locale) {
  const whole = Math.trunc(bps / 100);
  const fraction = String(bps % 100).padStart(2, '0').replace(/0+$/, '');
  const text = `${whole}${fraction ? `.${fraction}` : ''}%`;
  return locale === 'ne' ? toDevanagariDigits(text) : text;
}

/**
 * The sentences stating the taxes on menu prices (FR-20.3). One sentence when every item bills under
 * codes with the same taxes, which is the usual case (FOOD and BEV both carry service charge and VAT);
 * otherwise one per distinct set, naming the categories it applies to.
 */
function useTaxNotes(menu: GuestMenuData, locale: Locale) {
  const t = useTranslations('GuestMenu');
  // Browsers ship no Nepali list format (Chromium falls back to "and"), so Nepali joins with र
  const list = { format: (parts: string[]) => (locale === 'ne' && parts.length > 1 ? `${parts.slice(0, -1).join(', ')} र ${parts.at(-1)}` : new Intl.ListFormat('en', { type: 'conjunction' }).format(parts)) };
  const describe = (taxes: GuestTaxView[]) => {
    const name = (tax: GuestTaxView) => (tax.rateBps === null ? tax.name : `${tax.name} ${percent(tax.rateBps, locale)}`);
    const added = taxes.filter(tax => !tax.inclusive).map(name);
    const included = taxes.filter(tax => tax.inclusive).map(name);
    return [
      added.length > 0 ? t('tax_excluded', { taxes: list.format(added) }) : null,
      included.length > 0 ? t('tax_included', { taxes: list.format(included) }) : null,
    ].filter(Boolean).join(' ');
  };
  const groups = new Map<string, { text: string; categories: Set<string> }>();
  for (const item of menu.items) {
    const text = describe(menu.taxes[item.chargeCodeId] ?? []);
    const group = groups.get(text) ?? { text, categories: new Set<string>() };
    group.categories.add(item.categoryId);
    groups.set(text, group);
  }
  const named = (id: string) => {
    const category = menu.categories.find(c => c.id === id);
    return (locale === 'ne' ? category?.nameNe : null) ?? category?.name ?? '';
  };
  const notes = [...groups.values()].filter(group => group.text !== '');
  if (notes.length <= 1) {
    return notes.map(group => group.text);
  }
  return notes.map(group => `${list.format([...group.categories].map(named))}: ${group.text}`);
}

type Line = { quantity: number; note: string };
type GuestOrdering = { verified: boolean; orders: StayOrderView[]; actions: GuestActions };

/**
 * The estimated total of a cart (FR-20.4): per charge code, the subtotal plus its added percentage taxes in
 * compound order (service charge, then VAT on price + service charge), each rounded as the folio rounds
 * it. An estimate: delivery posts the exact figures (Unit 5.7).
 */
function estimate(menu: GuestMenuData, cart: Record<string, Line>) {
  const byCode = new Map<string, bigint>();
  for (const [id, line] of Object.entries(cart)) {
    const item = menu.items.find(i => i.id === id);
    if (item) {
      byCode.set(item.chargeCodeId, (byCode.get(item.chargeCodeId) ?? 0n) + BigInt(item.priceMinor) * BigInt(line.quantity));
    }
  }
  let subtotal = 0n;
  let taxes = 0n;
  for (const [code, net] of byCode) {
    subtotal += net;
    const added = (menu.taxes[code] ?? []).filter(tax => !tax.inclusive && tax.rateBps !== null).sort((a, b) => a.order - b.order);
    let earlier = 0n;
    let current = 0n;
    let order = added[0]?.order;
    for (const tax of added) {
      if (tax.order !== order) {
        earlier += current;
        current = 0n;
        order = tax.order;
      }
      current += percentOf(net + earlier, tax.rateBps!);
    }
    taxes += earlier + current;
  }
  return { subtotal, taxes, total: subtotal + taxes };
}

/**
 * The guest's room-service page (FR-20.3, FR-20.4; Units 5.3, 5.5). A phone screen: the hotel and room,
 * the language switch, the tax note, then the dishes by category. Until the browser has confirmed the stay
 * with the guest's last name the menu is read-only; then each dish gets Add, the cart sits at the end with
 * an estimated total, and the stay's orders show their progress and can be cancelled while waiting.
 */
export function GuestMenu(props: { menu: GuestMenuData; token: string; locale: Locale; ordering: GuestOrdering }) {
  const t = useTranslations('GuestMenu');
  const router = useRouter();
  const { menu, locale, ordering } = props;
  const notes = useTaxNotes(menu, locale);
  const local = (en: string, ne: string | null) => (locale === 'ne' && ne ? ne : en);
  const digits = (n: number | string) => (locale === 'ne' ? toDevanagariDigits(String(n)) : String(n));
  const money = (minor: bigint) => formatMoney(minor, menu.currency, locale);

  const [cart, setCart] = useState<Record<string, Line>>({});
  const [note, setNote] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<string | null>(null);
  const [soldOut, setSoldOut] = useState<string[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const count = Object.values(cart).reduce((sum, line) => sum + line.quantity, 0);
  const totals = estimate(menu, cart);
  const open = ordering.orders.some(order => order.status !== 'delivered' && order.status !== 'cancelled');

  // The bar at the bottom leads to the cart; once the cart itself is on screen it would only cover it
  const [cartInView, setCartInView] = useState(false);
  const hasCart = ordering.verified && count > 0;
  useEffect(() => {
    const cart = hasCart ? document.getElementById('cart') : null;
    if (!cart || typeof IntersectionObserver === 'undefined') {
      return undefined;
    }
    const observer = new IntersectionObserver(([entry]) => setCartInView(entry?.isIntersecting ?? false));
    observer.observe(cart);
    return () => observer.disconnect();
  }, [hasCart]);

  // While an order is on its way, check its progress now and then (the kitchen screen moves it)
  useEffect(() => {
    if (!open) {
      return undefined;
    }
    const timer = setInterval(() => router.refresh(), 20_000);
    return () => clearInterval(timer);
  }, [open, router]);

  const change = (id: string, by: number) => setCart((current) => {
    const quantity = (current[id]?.quantity ?? 0) + by;
    const { [id]: _removed, ...rest } = current;
    return quantity <= 0 ? rest : { ...current, [id]: { quantity: Math.min(50, quantity), note: current[id]?.note ?? '' } };
  });

  const failure = (result: { error: { code: string; fieldErrors?: Record<string, string[]> } }) => {
    const { code, fieldErrors } = result.error;
    if (code === 'UNAUTHENTICATED' || code === 'NOT_FOUND') {
      router.refresh(); // the session or the stay has ended: the page shows why
      return null;
    }
    if (code === 'RATE_LIMITED') {
      return t('error_rate_limited', { minutes: digits(Math.max(1, Math.ceil(Number(fieldErrors?.retryAfter?.[0] ?? 60) / 60))) });
    }
    if (fieldErrors?.unavailable) {
      setSoldOut(fieldErrors.unavailable);
      const names = menu.items.filter(item => fieldErrors.unavailable!.includes(item.id)).map(item => local(item.name, item.nameNe));
      return t('error_unavailable', { items: names.join(', ') || '—' });
    }
    return t('error_generic');
  };

  const send = () => startTransition(async () => {
    setError(null);
    setNotice(null);
    const result = await ordering.actions.place({
      token: props.token,
      idempotencyKey: key,
      input: { note, items: Object.entries(cart).map(([menuItemId, line]) => ({ menuItemId, quantity: line.quantity, note: line.note })) },
    });
    if (!result.ok) {
      setError(failure(result));
      return;
    }
    const { kotNo } = result.data as { kotNo: number };
    setCart({});
    setNote('');
    setSoldOut([]);
    setKey(crypto.randomUUID());
    setNotice(t('notice_sent', { kot: digits(kotNo) }));
    router.refresh();
  });

  return (
    <main className={cn('mx-auto min-h-dvh max-w-xl bg-background', count > 0
      ? `pb-28`
      : `pb-16`)}
    >
      <header className="flex items-start justify-between gap-4 px-5 pt-6 pb-4">
        <div className="min-w-0">
          <p className="truncate text-sm text-muted-foreground">{menu.propertyName}</p>
          <h1 className="mt-0.5 text-2xl font-semibold">{t('title')}</h1>
          <p className="mt-1 text-sm">
            {t('room')}
            {' '}
            <span className="num font-medium">{menu.roomNumber}</span>
          </p>
        </div>
        <LanguageSwitch token={props.token} locale={locale} />
      </header>

      <p
        role="status"
        className={notice
          ? `mx-5 mb-4 rounded-md border bg-card px-4 py-3 text-sm`
          : `sr-only`}
      >
        {notice}
      </p>

      {!ordering.verified && menu.items.length > 0 && <VerifyStay token={props.token} verify={ordering.actions.verify} digits={digits} />}

      {ordering.orders.length > 0 && (
        <OrderList orders={ordering.orders} token={props.token} cancel={ordering.actions.cancel} money={money} digits={digits} />
      )}

      {notes.length > 0 && (
        <div className="space-y-1 px-5 pb-4 text-sm text-muted-foreground">
          {notes.map(text => <p key={text}>{text}</p>)}
        </div>
      )}

      {menu.items.length === 0
        ? (
            <div className="
              mx-5 rounded-md border border-dashed bg-card px-5 py-8 text-sm
            "
            >
              <p className="font-medium">{t('empty_title')}</p>
              <p className="mt-1 text-muted-foreground">{t('call_reception')}</p>
            </div>
          )
        : (
            <>
              {menu.categories.length > 1 && (
                <nav
                  aria-label={t('categories_label')}
                  className="sticky top-0 z-10 border-y bg-background"
                >
                  <ul className="flex gap-1 overflow-x-auto px-3 py-2 text-sm">
                    {menu.categories.map(category => (
                      <li key={category.id} className="shrink-0">
                        <a
                          href={`#c-${category.id}`}
                          className="
                            block rounded-md px-2.5 py-1.5 whitespace-nowrap
                            text-muted-foreground
                            hover:bg-accent hover:text-foreground
                            focus-visible:outline-2 focus-visible:outline-ring
                          "
                        >
                          {local(category.name, category.nameNe)}
                        </a>
                      </li>
                    ))}
                  </ul>
                </nav>
              )}
              {menu.categories.map(category => (
                <section
                  key={category.id}
                  id={`c-${category.id}`}
                  aria-labelledby={`h-${category.id}`}
                  className="scroll-mt-14 pt-6"
                >
                  <h2
                    id={`h-${category.id}`}
                    className="px-5 pb-2 text-base font-semibold"
                  >
                    {local(category.name, category.nameNe)}
                  </h2>
                  <ul className="border-y bg-card">
                    {menu.items.filter(item => item.categoryId === category.id).map((item) => {
                      const name = local(item.name, item.nameNe);
                      const line = cart[item.id];
                      const gone = soldOut.includes(item.id);
                      return (
                        <li
                          key={item.id}
                          className={cn(`
                            border-b px-5 py-3.5
                            last:border-0
                          `, gone && `bg-destructive/5`)}
                        >
                          <div className="flex gap-4">
                            <div className="min-w-0 flex-1">
                              <p className="font-medium">
                                {name}
                                {item.isVeg && (
                                  <span className="
                                    ml-2 inline-block rounded-sm border px-1.5
                                    align-[0.1em] text-xs font-normal
                                    text-muted-foreground
                                  "
                                  >
                                    {t('veg')}
                                  </span>
                                )}
                              </p>
                              {local(item.description, item.descriptionNe) && (
                                <p className="
                                  mt-0.5 text-sm text-muted-foreground
                                "
                                >
                                  {local(item.description, item.descriptionNe)}
                                </p>
                              )}
                              <p className="mt-1 text-xs text-muted-foreground">{t('prep', { minutes: digits(item.avgPrepMinutes) })}</p>
                              {gone && (
                                <p className="
                                  mt-1 text-xs font-medium text-destructive
                                "
                                >
                                  {t('sold_out')}
                                </p>
                              )}
                            </div>
                            <div className="
                              flex shrink-0 flex-col items-end gap-2
                            "
                            >
                              <p className="text-right num font-medium">{money(BigInt(item.priceMinor))}</p>
                              {ordering.verified && (line
                                ? (
                                    <div className="flex items-center gap-2">
                                      <Button type="button" size="icon" variant="outline" aria-label={t('fewer', { item: name })} onClick={() => change(item.id, -1)}><Minus /></Button>
                                      <span className="w-6 text-center num" aria-live="polite">{digits(line.quantity)}</span>
                                      <Button type="button" size="icon" variant="outline" aria-label={t('more', { item: name })} disabled={line.quantity >= 50} onClick={() => change(item.id, 1)}><Plus /></Button>
                                    </div>
                                  )
                                : (
                                    <Button type="button" variant="outline" disabled={gone} aria-label={t('add_label', { item: name })} onClick={() => change(item.id, 1)}>{t('add')}</Button>
                                  ))}
                            </div>
                          </div>
                          {line && (
                            <Input
                              className="mt-2.5"
                              maxLength={200}
                              autoComplete="off"
                              placeholder={t('item_note')}
                              aria-label={t('item_note_label', { item: name })}
                              value={line.note}
                              onChange={event => setCart(current => ({ ...current, [item.id]: { ...line, note: event.target.value } }))}
                            />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}

              {hasCart && (
                <section
                  id="cart"
                  aria-labelledby="cart-title"
                  className="scroll-mt-4 px-5 pt-8"
                >
                  <h2 id="cart-title" className="text-base font-semibold">{t('cart_title')}</h2>
                  <ul className="mt-2 divide-y border-y text-sm">
                    {menu.items.filter(item => cart[item.id]).map(item => (
                      <li
                        key={item.id}
                        className="flex justify-between gap-4 py-2"
                      >
                        <span>{`${digits(cart[item.id]!.quantity)} × ${local(item.name, item.nameNe)}`}</span>
                        <span className="num">{money(BigInt(item.priceMinor) * BigInt(cart[item.id]!.quantity))}</span>
                      </li>
                    ))}
                  </ul>
                  <label
                    htmlFor="guest-note"
                    className="mt-4 block text-sm font-medium"
                  >
                    {t('order_note')}
                  </label>
                  <Input id="guest-note" className="mt-1.5" maxLength={300} autoComplete="off" placeholder={t('order_note_hint')} value={note} onChange={event => setNote(event.target.value)} />
                  <dl className="mt-4 space-y-1 text-sm">
                    <div className="flex justify-between">
                      <dt>{t('subtotal')}</dt>
                      <dd className="num">
                        {money(totals.subtotal)}
                      </dd>
                    </div>
                    <div className="flex justify-between text-muted-foreground">
                      <dt>{t('taxes')}</dt>
                      <dd className="num">
                        {money(totals.taxes)}
                      </dd>
                    </div>
                    <div className="flex justify-between pt-1 font-semibold">
                      <dt>{t('estimated_total')}</dt>
                      <dd className="num">
                        {money(totals.total)}
                      </dd>
                    </div>
                  </dl>
                  <p className="mt-2 text-xs text-muted-foreground">{t('charged_to_room')}</p>
                  {error && (
                    <p
                      role="alert"
                      className="mt-3 text-sm text-destructive"
                    >
                      {error}
                    </p>
                  )}
                  <Button type="button" size="lg" className="mt-4 w-full" pending={pending} onClick={send}>{pending ? t('sending') : t('place_order')}</Button>
                </section>
              )}

              <p className="px-5 pt-8 text-sm text-muted-foreground">{t('call_reception')}</p>

              {hasCart && !cartInView && (
                <div className="
                  fixed inset-x-0 bottom-0 z-20 border-t bg-background/95
                  pb-[env(safe-area-inset-bottom)]
                "
                >
                  <div className="
                    mx-auto flex max-w-xl items-center justify-between gap-4
                    px-5 py-3
                  "
                  >
                    <p className="text-sm">
                      <span>{t('cart_count', { count, shown: digits(count) })}</span>
                      <span className="ml-2 num font-medium">{money(totals.total)}</span>
                    </p>
                    <Button asChild size="lg"><a href="#cart">{t('review')}</a></Button>
                  </div>
                </div>
              )}
            </>
          )}
    </main>
  );
}

/** The one question before ordering: the last name on the booking (FR-20.4). */
function VerifyStay(props: { token: string; verify: GuestAction; digits: (n: number) => string }) {
  const t = useTranslations('GuestMenu');
  const router = useRouter();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    startTransition(async () => {
      setError(null);
      const result = await props.verify({ token: props.token, input: { lastName: name } });
      if (result.ok) {
        router.refresh();
        return;
      }
      const { code, fieldErrors } = result.error;
      setError(code === 'RATE_LIMITED'
        ? t('error_rate_limited', { minutes: props.digits(Math.max(1, Math.ceil(Number(fieldErrors?.retryAfter?.[0] ?? 60) / 60))) })
        : fieldErrors?.lastName?.[0] === 'mismatch'
          ? t('error_name')
          : code === 'NOT_FOUND' ? t('unavailable_body') : t('error_generic'));
    });
  };
  return (
    <section
      aria-labelledby="verify-title"
      className="mx-5 mb-6 rounded-lg border bg-card p-5"
    >
      <h2 id="verify-title" className="text-base font-semibold">{t('verify_title')}</h2>
      <p className="mt-1 text-sm text-muted-foreground">{t('verify_body')}</p>
      <form onSubmit={submit} className="mt-4 space-y-3" noValidate>
        <div>
          <label htmlFor="guest-last-name" className="text-sm font-medium">{t('last_name')}</label>
          <Input
            id="guest-last-name"
            className="mt-1.5"
            autoComplete="family-name"
            autoCapitalize="words"
            maxLength={100}
            required
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'verify-error' : undefined}
            value={name}
            onChange={event => setName(event.target.value)}
          />
        </div>
        {error && (
          <p
            id="verify-error"
            role="alert"
            className="text-sm text-destructive"
          >
            {error}
          </p>
        )}
        <Button type="submit" size="lg" className="w-full" pending={pending} disabled={name.trim() === ''}>{pending ? t('checking') : t('verify_submit')}</Button>
      </form>
    </section>
  );
}

/** The stay's orders, newest first, with the kitchen's progress; one still waiting can be cancelled. */
function OrderList(props: { orders: StayOrderView[]; token: string; cancel: GuestAction; money: (minor: bigint) => string; digits: (n: number | string) => string }) {
  const t = useTranslations('GuestMenu');
  const router = useRouter();
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const cancel = (orderId: string) => startTransition(async () => {
    setError(null);
    const result = await props.cancel({ token: props.token, input: { orderId } });
    setConfirming(null);
    if (!result.ok) {
      setError(result.error.code === 'CONFLICT' ? t('error_cancel_started') : t('error_generic'));
    }
    router.refresh();
  });
  return (
    <section aria-labelledby="orders-title" className="mb-6 px-5">
      <div className="flex items-center justify-between gap-4">
        <h2 id="orders-title" className="text-base font-semibold">{t('orders_title')}</h2>
        <Button type="button" size="sm" variant="ghost" onClick={() => router.refresh()}>{t('refresh')}</Button>
      </div>
      <p className="text-xs text-muted-foreground">{t('orders_before_taxes')}</p>
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
      <ul className="mt-2 divide-y rounded-lg border bg-card">
        {props.orders.map(order => (
          <li
            key={order.id}
            className={cn('px-4 py-3', order.status === 'cancelled' && `
              text-muted-foreground
            `)}
          >
            <div className="flex items-baseline justify-between gap-4">
              <p className="text-sm">
                <span className="num font-medium">{t('kot', { no: props.digits(order.kotNo) })}</span>
                <span className="ml-2">{t(`status_${order.status}`)}</span>
              </p>
              <p className="num text-sm">{props.money(BigInt(order.totalMinor))}</p>
            </div>
            <p className="mt-1 text-sm">{order.items.map(line => `${props.digits(line.quantity)} × ${line.name}`).join(', ')}</p>
            {order.status === 'placed' && (confirming === order.id
              ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="text-sm">{t('cancel_confirm')}</span>
                    <Button type="button" size="sm" variant="destructive" pending={pending} onClick={() => cancel(order.id)}>{t('cancel_yes')}</Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(null)}>{t('cancel_keep')}</Button>
                  </div>
                )
              : (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="mt-2"
                    onClick={() => setConfirming(order.id)}
                  >
                    {t('cancel')}
                    <span className="sr-only">{` ${t('kot', { no: props.digits(order.kotNo) })}`}</span>
                  </Button>
                ))}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** English and Nepali, each in its own language; the current one is marked, not linked. */
function LanguageSwitch(props: { token: string; locale: Locale }) {
  const t = useTranslations('GuestMenu');
  const options: { locale: Locale; label: string }[] = [{ locale: 'en', label: 'English' }, { locale: 'ne', label: 'नेपाली' }];
  return (
    <nav aria-label={t('language_label')} className="shrink-0">
      <ul className="flex rounded-md border bg-card p-0.5 text-sm">
        {options.map(option => (
          <li key={option.locale}>
            {option.locale === props.locale
              ? (
                  <span
                    aria-current="true"
                    lang={option.locale}
                    className="
                      block rounded-sm bg-primary px-2.5 py-1
                      text-primary-foreground
                    "
                  >
                    {option.label}
                  </span>
                )
              : (
                  <Link
                    href={`/r/${props.token}`}
                    locale={option.locale}
                    lang={option.locale}
                    className={cn(`
                      block rounded-sm px-2.5 py-1 text-muted-foreground
                    `, `
                      hover:text-foreground
                      focus-visible:outline-2 focus-visible:outline-ring
                    `)}
                  >
                    {option.label}
                  </Link>
                )}
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * One page for every reason the menu can't be shown (unknown or replaced code, inactive room, no checked-in
 * stay), so a code reveals nothing about who is staying.
 */
export function GuestMenuUnavailable() {
  const t = useTranslations('GuestMenu');
  return (
    <main className="
      flex min-h-dvh items-center justify-center bg-background px-6 py-12
    "
    >
      <section
        aria-labelledby="unavailable"
        className="w-full max-w-sm space-y-2 rounded-lg border bg-card p-6"
      >
        <h1 id="unavailable" className="text-lg font-semibold">{t('unavailable_title')}</h1>
        <p className="text-sm text-muted-foreground">{t('unavailable_body')}</p>
      </section>
    </main>
  );
}
