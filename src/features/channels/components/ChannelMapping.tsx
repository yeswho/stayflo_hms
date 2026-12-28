'use client';

import type { ChannelMappingChoices, ChannelMappingView } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { selectClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { bpsToPercent, percentToBps } from '@/utils/money';
import { formatInstant } from '@/utils/nepali-date';
import { MARKUP_MAX_BPS, MARKUP_MIN_BPS, SaveMappingInput } from '../model';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;

const PROBLEMS = ['unknown_code', 'room_type_inactive', 'room_type_twice', 'room_unmapped', 'plan_inactive', 'parent_not_pushable', 'currency_mismatch', 'occupancy_not_offered', 'occupancy_too_high', 'markup'] as const;
const problemKey = (reason: string | undefined) => `map_problem_${(PROBLEMS as readonly string[]).includes(reason ?? '') ? reason as (typeof PROBLEMS)[number] : 'markup'}` as const;
const CATALOG_REASONS = ['no_key', 'unauthorized', 'not_found', 'rate_limited', 'rejected', 'unavailable'] as const;
const catalogKey = (reason: string | undefined) => `reason_${(CATALOG_REASONS as readonly string[]).includes(reason ?? '') ? reason as (typeof CATALOG_REASONS)[number] : 'unavailable'}` as const;

/**
 * The mapping sheet (Unit 9.2): each channel room with the room type it sells, and under it each channel
 * rate with its rate plan, occupancy, markup and whether it is sold. Saving sends the whole table.
 */
export function MappingForm(props: {
  connectionId: string;
  providerName: string;
  mapping: ChannelMappingView;
  choices: ChannelMappingChoices;
  property: { propertySlug: string; propertyId: string };
  timezone: string;
  refresh: PropertyAction;
  save: PropertyAction;
  submissionKey: string;
  onDone: () => void;
}) {
  const t = useTranslations('Channels');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const { mapping, choices } = props;
  const catalog = mapping.catalog;
  const roomTypes = choices.roomTypes.filter(type => type.isActive);
  const plans = choices.plans.filter(plan => plan.isActive);

  const [rooms, setRooms] = useState(() => (catalog?.rooms ?? []).map(room => ({
    channelRoomCode: room.code,
    roomTypeId: mapping.rooms.find(row => row.channelRoomCode === room.code)?.roomTypeId ?? '',
  })));
  const [rates, setRates] = useState(() => (catalog?.rates ?? []).map((rate) => {
    const row = mapping.rates.find(r => r.channelRateCode === rate.code);
    return {
      channelRateCode: rate.code,
      ratePlanId: row?.ratePlanId ?? '',
      occupancy: String(row?.occupancy ?? rate.occupancies.at(-1) ?? 2),
      markup: bpsToPercent(row?.markupBps ?? 0),
      active: row?.active ?? true,
    };
  }));
  const [markupErrors, setMarkupErrors] = useState<Record<string, string>>({});

  const form = useActionForm(
    SaveMappingInput,
    input => props.save({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => {
      props.onDone();
      router.refresh();
    },
    { explain: (field, reason) => (field === 'rates' ? t('map_needs_mapping') : t(problemKey(reason))) },
  );
  const err = { ...form.fieldErrors, ...markupErrors };

  const submit = () => {
    const bad: Record<string, string> = {};
    const markups = rates.map((rate, i) => {
      try {
        const bps = percentToBps(rate.markup || '0');
        if (bps >= MARKUP_MIN_BPS && bps <= MARKUP_MAX_BPS) {
          return bps;
        }
      } catch {}
      bad[`rates.${i}.markupBps`] = t('map_problem_markup');
      return 0;
    });
    setMarkupErrors(bad);
    if (Object.keys(bad).length > 0) {
      return;
    }
    form.submit({
      connectionId: props.connectionId,
      rooms: rooms.map(room => ({ channelRoomCode: room.channelRoomCode, roomTypeId: room.roomTypeId || null })),
      rates: rates.map((rate, i) => ({ channelRateCode: rate.channelRateCode, ratePlanId: rate.ratePlanId || null, occupancy: Number(rate.occupancy), markupBps: markups[i]!, active: rate.active })),
    });
  };

  const readCatalog = () => {
    setRefreshError(null);
    startRefresh(async () => {
      const result = await props.refresh({ ...props.property, input: { connectionId: props.connectionId } });
      if (!result.ok) {
        setRefreshError(t(catalogKey(result.error.fieldErrors?.catalog?.[0])));
        return;
      }
      props.onDone();
      router.refresh();
    });
  };

  const typeName = (id: string) => choices.roomTypes.find(type => type.id === id);
  const planName = (id: string) => choices.plans.find(plan => plan.id === id);
  const broken = [...mapping.rooms.filter(row => row.broken).map(row => ({ code: row.channelRoomCode, to: typeName(row.roomTypeId) })), ...mapping.rates.filter(row => row.broken).map(row => ({ code: row.channelRateCode, to: planName(row.ratePlanId) }))];
  const mappedCount = rates.filter(rate => rate.ratePlanId && rate.active).length;
  const error = (field: string) => err[field] && (
    <p
      id={`${field}-error`}
      className="mt-1 text-xs text-destructive"
    >
      {err[field]}
    </p>
  );

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('map_title', { provider: props.providerName })}</SheetTitle>
        <SheetDescription>{t('map_description')}</SheetDescription>
      </SheetHeader>

      <div className="
        flex flex-wrap items-center justify-between gap-2 border-y px-5 py-3
        text-sm
      "
      >
        <span className="text-muted-foreground">
          {mapping.catalogFetchedAt
            ? t.rich('map_catalog_read', { date: formatInstant(mapping.catalogFetchedAt, locale, props.timezone), n: chunks => (
                <span className="num">
                  {chunks}
                </span>
              ) })
            : t('map_catalog_unread')}
        </span>
        <Button type="button" variant="outline" size="sm" pending={refreshing} onClick={readCatalog}>
          {catalog ? t('map_refresh') : t('map_read')}
        </Button>
        {refreshError && (
          <p
            role="alert"
            className="w-full text-sm text-destructive"
          >
            {refreshError}
          </p>
        )}
      </div>

      <div className="flex-1 overflow-x-auto px-5 py-4">
        {!catalog && <p className="text-sm text-muted-foreground">{t('map_empty')}</p>}
        {catalog && catalog.rooms.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {t('map_catalog_empty', { provider: props.providerName })}
          </p>
        )}
        {catalog && catalog.rooms.length > 0 && (
          <table className="w-full min-w-160 border-collapse text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th scope="col" className="py-2 pr-3 font-medium">{t('map_col_channel', { provider: props.providerName })}</th>
                <th scope="col" className="py-2 pr-3 font-medium">{t('map_col_stayflo')}</th>
                <th scope="col" className="w-24 py-2 pr-3 font-medium">{t('map_col_guests')}</th>
                <th scope="col" className="w-24 py-2 pr-3 font-medium">{t('map_col_markup')}</th>
                <th scope="col" className="w-14 py-2 font-medium">{t('map_col_sell')}</th>
              </tr>
            </thead>
            {catalog.rooms.map((room, r) => {
              const roomTypeId = rooms[r]!.roomTypeId;
              const roomType = roomTypes.find(type => type.id === roomTypeId);
              const roomField = `rooms.${r}.roomTypeId`;
              return (
                <tbody
                  key={room.code}
                  className="
                    border-b
                    last:border-b-0
                  "
                >
                  <tr className="align-top">
                    <th
                      scope="row"
                      className="py-2.5 pr-3 text-left font-medium"
                    >
                      {room.name}
                      <span className="
                        block num text-xs font-normal text-muted-foreground
                      "
                      >
                        {room.code}
                      </span>
                    </th>
                    <td className="py-2 pr-3" colSpan={4}>
                      <select
                        aria-label={t('map_room_label', { room: room.name })}
                        className={cn(selectClass, 'max-w-xs', !roomTypeId && `
                          text-muted-foreground
                        `)}
                        value={roomTypeId}
                        aria-invalid={Boolean(err[roomField])}
                        aria-describedby={err[roomField] ? `${roomField}-error` : undefined}
                        onChange={e => setRooms(list => list.map((x, i) => (i === r ? { ...x, roomTypeId: e.target.value } : x)))}
                      >
                        <option value="">{t('map_not_sold')}</option>
                        {roomTypes.map(type => <option key={type.id} value={type.id}>{`${type.code} · ${type.name}`}</option>)}
                      </select>
                      {error(roomField)}
                    </td>
                  </tr>
                  {catalog.rates.map((rate, i) => ({ rate, i })).filter(({ rate }) => rate.roomCode === room.code).map(({ rate, i }) => {
                    const value = rates[i]!;
                    const planField = `rates.${i}.ratePlanId`;
                    const occupancyField = `rates.${i}.occupancy`;
                    const markupField = `rates.${i}.markupBps`;
                    const set = (patch: Partial<typeof value>) => setRates(list => list.map((x, k) => (k === i ? { ...x, ...patch } : x)));
                    const occupancies = rate.occupancies.length ? rate.occupancies : Array.from({ length: roomType?.maxOccupancy ?? 4 }, (_, k) => k + 1);
                    return (
                      <tr key={rate.code} className="align-top">
                        <th
                          scope="row"
                          className="py-2 pr-3 pl-4 text-left font-normal"
                        >
                          {rate.name}
                          <span className="
                            block num text-xs text-muted-foreground
                          "
                          >
                            {rate.code}
                          </span>
                        </th>
                        <td className="py-2 pr-3">
                          <select
                            aria-label={t('map_rate_label', { rate: rate.name, room: room.name })}
                            className={cn(selectClass, !value.ratePlanId && `
                              text-muted-foreground
                            `)}
                            value={value.ratePlanId}
                            disabled={!roomTypeId}
                            aria-invalid={Boolean(err[planField])}
                            aria-describedby={err[planField] ? `${planField}-error` : undefined}
                            onChange={e => set({ ratePlanId: e.target.value })}
                          >
                            <option value="">{t('map_not_sold')}</option>
                            {plans.map(plan => <option key={plan.id} value={plan.id}>{`${plan.code} · ${plan.name}`}</option>)}
                          </select>
                          {error(planField)}
                        </td>
                        <td className="py-2 pr-3">
                          <select
                            aria-label={t('map_guests_label', { rate: rate.name })}
                            className={cn(selectClass, 'num')}
                            value={value.occupancy}
                            disabled={!value.ratePlanId}
                            aria-invalid={Boolean(err[occupancyField])}
                            aria-describedby={err[occupancyField] ? `${occupancyField}-error` : undefined}
                            onChange={e => set({ occupancy: e.target.value })}
                          >
                            {occupancies.map(n => <option key={n} value={n}>{n}</option>)}
                          </select>
                          {error(occupancyField)}
                        </td>
                        <td className="py-2 pr-3">
                          <div className="relative">
                            <Input
                              aria-label={t('map_markup_label', { rate: rate.name })}
                              inputMode="decimal"
                              className="pr-6 text-right num"
                              value={value.markup}
                              disabled={!value.ratePlanId}
                              aria-invalid={Boolean(err[markupField])}
                              aria-describedby={err[markupField] ? `${markupField}-error` : undefined}
                              onChange={e => set({ markup: e.target.value })}
                            />
                            <span
                              aria-hidden="true"
                              className="
                                pointer-events-none absolute inset-y-0 right-2
                                flex items-center text-xs text-muted-foreground
                              "
                            >
                              %
                            </span>
                          </div>
                          {error(markupField)}
                        </td>
                        <td className="py-2 text-center">
                          <input
                            type="checkbox"
                            aria-label={t('map_sell_label', { rate: rate.name })}
                            className="mt-2.5 size-4 accent-primary"
                            checked={Boolean(value.ratePlanId) && value.active}
                            disabled={!value.ratePlanId}
                            onChange={e => set({ active: e.target.checked })}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              );
            })}
          </table>
        )}

        {broken.length > 0 && (
          <section
            aria-labelledby="map-broken"
            className="
              mt-6 rounded-md border border-destructive/40 px-4 py-3 text-sm
            "
          >
            <h3 id="map-broken" className="font-medium text-destructive">{t('map_broken_title', { provider: props.providerName })}</h3>
            <p className="mt-1 text-muted-foreground">{t('map_broken_body')}</p>
            <ul className="mt-2 space-y-1">
              {broken.map(row => (
                <li key={row.code}>
                  <span className="num">{row.code}</span>
                  <span className="text-muted-foreground">{' → '}</span>
                  {row.to ? `${row.to.code} · ${row.to.name}` : '—'}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>

      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{err.rates ?? form.message}</p>}
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">{t('map_count', { mapped: mappedCount, total: rates.length })}</p>
          <Button type="submit" pending={form.pending} disabled={!catalog}>{t('map_save')}</Button>
        </div>
      </SheetFooter>
    </form>
  );
}
