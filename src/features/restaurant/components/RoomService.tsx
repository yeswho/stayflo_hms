'use client';

import type { OrderMenu, StayOrderView } from '../queries';
import type { PropertyAction, PropertyRef } from './types';
import { Minus, Plus } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { createContext, use, useState, useTransition } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatMoney } from '@/utils/money';
import { toDevanagariDigits } from '@/utils/nepali-date';

// Staff room-service orders (FR-20.7, Unit 5.4). One provider per page holds the side sheet; any number of
// "Room service" buttons (a reservation, each in-house row of the front desk) open it for their stay.

/** The stay an order is for, as the button that opens the sheet knows it. */
export type RoomServiceStay = { reservationId: string; roomNumber: string; guestName: string };

type Ordering = { property: PropertyRef; currency: string; menu: OrderMenu; place: PropertyAction };

const OpenContext = createContext<((stay: RoomServiceStay) => void) | null>(null);

/** Holds the order sheet for its page and announces each ticket sent. */
export function RoomServiceProvider(props: Ordering & { children: React.ReactNode }) {
  const t = useTranslations('RoomService');
  const router = useRouter();
  const [stay, setStay] = useState<RoomServiceStay | null>(null);
  // One idempotency key per opened sheet: a retried send places the order once
  const [key, setKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const open = (next: RoomServiceStay) => {
    setNotice(null);
    setKey(crypto.randomUUID());
    setStay(next);
  };

  return (
    <OpenContext value={open}>
      <p role="status" className={notice ? 'mb-4 text-sm' : 'sr-only'}>{notice}</p>
      {props.children}
      <Sheet open={stay !== null} onOpenChange={isOpen => !isOpen && setStay(null)}>
        <SheetContent className="
          w-full gap-0
          sm:max-w-md
        "
        >
          {stay && (
            <OrderForm
              {...props}
              stay={stay}
              submissionKey={key}
              onPlaced={(kotNo) => {
                setStay(null);
                setNotice(t('notice_sent', { kot: kotNo, room: stay.roomNumber }));
                router.refresh();
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </OpenContext>
  );
}

/** Opens the order sheet for one stay. Renders nothing outside a RoomServiceProvider. */
export function RoomServiceButton(props: { stay: RoomServiceStay; variant?: 'outline' | 'ghost' }) {
  const t = useTranslations('RoomService');
  const open = use(OpenContext);
  if (!open) {
    return null;
  }
  return (
    <Button type="button" size="sm" variant={props.variant ?? 'outline'} onClick={() => open(props.stay)}>
      {t('open')}
      <span className="sr-only">{` ${t('for_room', { room: props.stay.roomNumber })}`}</span>
    </Button>
  );
}

type Line = { quantity: number; note: string };

function OrderForm(props: Ordering & { stay: RoomServiceStay; submissionKey: string; onPlaced: (kotNo: number) => void }) {
  const t = useTranslations('RoomService');
  const tForms = useTranslations('Forms');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const [lines, setLines] = useState<Record<string, Line>>({});
  const [note, setNote] = useState('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [soldOut, setSoldOut] = useState<string[]>([]);
  const [pending, startSend] = useTransition();
  const money = (minor: bigint) => formatMoney(minor, props.currency, locale);

  const change = (id: string, by: number) => setLines((current) => {
    const quantity = Math.min(50, Math.max(0, (current[id]?.quantity ?? 0) + by));
    const next = { ...current };
    if (quantity === 0) {
      delete next[id];
    } else {
      next[id] = { quantity, note: current[id]?.note ?? '' };
    }
    return next;
  });
  const chosen = props.menu.items.filter(item => lines[item.id]);
  const count = chosen.reduce((sum, item) => sum + lines[item.id]!.quantity, 0);
  const subtotal = chosen.reduce((sum, item) => sum + BigInt(item.priceMinor) * BigInt(lines[item.id]!.quantity), 0n);
  const needle = query.trim().toLocaleLowerCase();
  const shown = props.menu.items.filter(item => !needle || item.name.toLocaleLowerCase().includes(needle) || item.nameNe?.includes(query.trim()));

  const send = () => {
    setError(null);
    if (chosen.length === 0) {
      setError(t('error_empty'));
      return;
    }
    startSend(async () => {
      const result = await props.place({
        ...props.property,
        idempotencyKey: props.submissionKey,
        input: { reservationId: props.stay.reservationId, note, items: chosen.map(item => ({ menuItemId: item.id, quantity: lines[item.id]!.quantity, note: lines[item.id]!.note })) },
      });
      if (result.ok) {
        props.onPlaced((result.data as { kotNo: number }).kotNo);
        return;
      }
      const fields = result.error.fieldErrors ?? {};
      if (fields.unavailable) {
        setSoldOut(fields.unavailable);
        const names = props.menu.items.filter(item => fields.unavailable!.includes(item.id)).map(item => item.name);
        setError(t('error_unavailable', { items: names.join(', ') }));
      } else if (fields.reservationId) {
        setError(t('error_not_in_house'));
      } else {
        setError(result.error.code === 'FORBIDDEN' ? tForms('error_forbidden') : tForms('error_generic'));
      }
    });
  };

  return (
    <form
      noValidate
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <SheetHeader className="px-5 pt-5 pb-3">
        <SheetTitle>{t('title', { room: props.stay.roomNumber })}</SheetTitle>
        <SheetDescription>{props.stay.guestName}</SheetDescription>
      </SheetHeader>
      <div className="px-5 pb-3">
        <label htmlFor="rs-find" className="sr-only">{t('find')}</label>
        <Input id="rs-find" type="search" autoFocus autoComplete="off" placeholder={t('find')} value={query} onChange={event => setQuery(event.target.value)} />
      </div>
      <div className="flex-1 overflow-y-auto border-y">
        {props.menu.items.length === 0 && (
          <p className="px-5 py-8 text-sm text-muted-foreground">
            {t('menu_empty')}
          </p>
        )}
        {props.menu.items.length > 0 && shown.length === 0 && (
          <p className="px-5 py-8 text-sm text-muted-foreground">
            {t('no_match', { query })}
          </p>
        )}
        {props.menu.categories.map((category) => {
          const items = shown.filter(item => item.categoryId === category.id);
          if (items.length === 0) {
            return null;
          }
          return (
            <section key={category.id} aria-labelledby={`rs-c-${category.id}`}>
              <h3
                id={`rs-c-${category.id}`}
                className="
                  sticky top-0 border-b bg-muted px-5 py-1.5 text-xs font-medium
                "
              >
                {category.name}
              </h3>
              <ul>
                {items.map((item) => {
                  const line = lines[item.id];
                  const gone = soldOut.includes(item.id);
                  return (
                    <li
                      key={item.id}
                      className={cn(`
                        border-b px-5 py-2.5
                        last:border-0
                      `, gone && `bg-destructive/5`)}
                    >
                      <div className="flex items-center gap-3">
                        <div className="min-w-0 flex-1 text-sm">
                          <span className={line ? 'font-medium' : undefined}>{item.name}</span>
                          {item.isVeg && (
                            <Badge
                              variant="outline"
                              className="ml-2 font-normal text-muted-foreground"
                            >
                              {t('veg')}
                            </Badge>
                          )}
                          {gone && (
                            <span className="ml-2 text-xs text-destructive">
                              {t('sold_out')}
                            </span>
                          )}
                          <span className="
                            block num text-xs text-muted-foreground
                          "
                          >
                            {money(BigInt(item.priceMinor))}
                          </span>
                        </div>
                        {line
                          ? (
                              <div className="flex items-center gap-1">
                                <Button type="button" size="icon-sm" variant="outline" aria-label={t('fewer', { item: item.name })} onClick={() => change(item.id, -1)}><Minus /></Button>
                                <span
                                  aria-live="polite"
                                  className="w-7 text-center num text-sm"
                                >
                                  {locale === 'ne' ? toDevanagariDigits(String(line.quantity)) : line.quantity}
                                </span>
                                <Button type="button" size="icon-sm" variant="outline" aria-label={t('more', { item: item.name })} disabled={line.quantity >= 50} onClick={() => change(item.id, 1)}><Plus /></Button>
                              </div>
                            )
                          : <Button type="button" size="sm" variant="ghost" aria-label={t('add_label', { item: item.name })} onClick={() => change(item.id, 1)}>{t('add')}</Button>}
                      </div>
                      {line && (
                        <Input
                          aria-label={t('item_note_label', { item: item.name })}
                          placeholder={t('item_note')}
                          maxLength={200}
                          className="mt-2 h-8 text-sm"
                          value={line.note}
                          onChange={event => setLines(current => ({ ...current, [item.id]: { ...current[item.id]!, note: event.target.value } }))}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
      <div className="space-y-3 px-5 py-4">
        <div>
          <label htmlFor="rs-note" className="text-sm font-medium">{t('order_note')}</label>
          <Input
            id="rs-note"
            maxLength={300}
            autoComplete="off"
            className="mt-1.5"
            value={note}
            onChange={event => setNote(event.target.value)}
          />
        </div>
        <div className="flex items-baseline justify-between text-sm">
          <span>{t('summary', { count, shown: locale === 'ne' ? toDevanagariDigits(String(count)) : String(count) })}</span>
          <span className="num font-medium">{money(subtotal)}</span>
        </div>
        <p className="-mt-2 text-xs text-muted-foreground">{t('before_taxes')}</p>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" className="w-full" disabled={pending || count === 0}>{t('send')}</Button>
      </div>
    </form>
  );
}

const OPEN = new Set(['placed', 'preparing', 'ready']);

/**
 * The reservation's room service: its orders (newest first) with status and total, and the button to order
 * more while the guest is in house.
 */
export function RoomServicePanel(props: { stay: RoomServiceStay; orders: StayOrderView[]; currency: string; canOrder: boolean }) {
  const t = useTranslations('RoomService');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const digits = (value: number) => (locale === 'ne' ? toDevanagariDigits(String(value)) : String(value));

  return (
    <section aria-labelledby="room-service-heading" className="mt-10 space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 id="room-service-heading" className="text-base font-semibold">{t('panel_title')}</h2>
        {props.canOrder && <RoomServiceButton stay={props.stay} />}
      </div>
      {props.orders.length === 0
        ? (
            <p className="
              rounded-md border border-dashed bg-card px-5 py-6 text-sm
              text-muted-foreground
            "
            >
              {props.canOrder ? t('panel_empty') : t('panel_empty_read')}
            </p>
          )
        : (
            <ul className="rounded-md border bg-card">
              {props.orders.map(order => (
                <li
                  key={order.id}
                  className={cn(`
                    border-b px-4 py-3 text-sm
                    last:border-0
                  `, order.status === 'cancelled' && `text-muted-foreground`)}
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="num font-medium">{t('kot', { no: digits(order.kotNo) })}</span>
                    <Badge
                      variant={OPEN.has(order.status) ? 'default' : 'outline'}
                      className="font-normal"
                    >
                      {t(`status_${order.status}`)}
                    </Badge>
                    {order.source === 'guest_qr' && (
                      <span className="text-xs text-muted-foreground">
                        {t('by_guest')}
                      </span>
                    )}
                    <span className="ml-auto num font-medium">{formatMoney(BigInt(order.totalMinor), props.currency, locale)}</span>
                  </div>
                  <p className="mt-1">
                    {order.items.map(item => `${digits(item.quantity)} × ${item.name}`).join(', ')}
                  </p>
                  {order.note && (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {order.note}
                    </p>
                  )}
                  {order.cancelReason && <p className="mt-0.5 text-xs">{t('cancelled_because', { reason: order.cancelReason })}</p>}
                </li>
              ))}
            </ul>
          )}
    </section>
  );
}
