'use client';

import type { GroupBlockDetail, GroupBlockRow, GroupChoices } from '../groupQueries';
import type { PropertyAction, PropertyRef } from './types';
import { UsersRound } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass, textareaClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { cn } from '@/utils/Helpers';
import { formatMoney, toMinor } from '@/utils/money';
import { formatAd, formatCount } from '@/utils/nepali-date';
import { CreateGroupBlockInput, MAX_GROUP_NIGHTS, UpdateGroupBlockInput } from '../model';
import { defaultCutOff, stayDates, useNightLabel } from './groupDates';

/**
 * Group blocks (Unit 12.1, FR-24.1): the groups still to come or in the house, or those that left, with how
 * many of their room nights reservations use and what they owe in deposits. Sales holds a new group's rooms
 * from a side sheet.
 */
export function GroupBlocks(props: {
  property: PropertyRef;
  blocks: GroupBlockRow[];
  past: boolean;
  currency: string;
  businessDate: string;
  horizonEnd: string;
  choices: GroupChoices;
  /** Null without group_block.manage. */
  createBlock: PropertyAction | null;
  /**
   * A block started from an event (Unit 14.4, FR-27.4): the sheet opens filled in from it, and once the block
   * is created `linkEvent` links it to the event before its page opens (the event page offers the link again
   * if that fails).
   */
  prefill?: (GroupPrefill & { eventId: string }) | null;
  linkEvent?: PropertyAction | null;
}) {
  const t = useTranslations('Groups');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [open, setOpen] = useState(Boolean(props.prefill && props.createBlock));
  const [key, setKey] = useState(() => (props.prefill ? crypto.randomUUID() : ''));
  const base = `/dashboard/${props.property.propertySlug}/groups`;
  const money = (decimal: string) => formatMoney(toMinor(decimal, props.currency), props.currency, locale);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label={t('views')} className="flex gap-1 text-sm">
          {[{ past: false, label: t('view_current') }, { past: true, label: t('view_past') }].map(view => (
            <Link
              key={String(view.past)}
              href={view.past ? `${base}?past=1` : base}
              aria-current={view.past === props.past ? 'page' : undefined}
              className={cn(`
                rounded-md px-2.5 py-1 text-muted-foreground
                hover:bg-muted hover:text-foreground
                focus-visible:outline-2 focus-visible:outline-offset-2
                focus-visible:outline-ring
              `, view.past === props.past && `
                bg-muted font-medium text-foreground
              `)}
            >
              {view.label}
            </Link>
          ))}
        </nav>
        {props.createBlock && (
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setKey(crypto.randomUUID());
              setOpen(true);
            }}
          >
            {t('new_group')}
          </Button>
        )}
      </div>

      {props.blocks.length === 0
        ? <EmptyState icon={UsersRound} title={props.past ? t('empty_past') : t('empty')} description={props.past ? undefined : t('empty_hint')} />
        : (
            <div className="overflow-x-auto rounded-md border bg-card">
              <table className="w-full text-sm">
                <caption className="sr-only">{props.past ? t('caption_past') : t('caption')}</caption>
                <thead className="
                  border-b bg-muted/40 text-xs text-muted-foreground
                "
                >
                  <tr>
                    <th scope="col" className="px-4 py-2 text-left font-medium">{t('group')}</th>
                    <th scope="col" className="px-4 py-2 text-left font-medium">{t('dates')}</th>
                    <th scope="col" className="px-4 py-2 text-left font-medium">{t('release_date')}</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">{t('room_nights')}</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">{t('reservations')}</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">{t('deposits_outstanding')}</th>
                  </tr>
                </thead>
                <tbody>
                  {props.blocks.map(b => (
                    <tr
                      key={b.id}
                      className="
                        border-b
                        last:border-0
                      "
                    >
                      <th
                        scope="row"
                        className="px-4 py-2 text-left font-medium"
                      >
                        <Link
                          href={`${base}/${b.id}`}
                          className="
                            underline-offset-4
                            hover:underline
                            focus-visible:outline-2
                            focus-visible:outline-offset-2
                            focus-visible:outline-ring
                          "
                        >
                          {b.name}
                        </Link>
                        {b.contactName && (
                          <span className="
                            block text-xs font-normal text-muted-foreground
                          "
                          >
                            {b.contactName}
                          </span>
                        )}
                      </th>
                      <td className="px-4 py-2 num whitespace-nowrap">{stayDates(b.arrival, b.departure, locale)}</td>
                      <td className="px-4 py-2 whitespace-nowrap">
                        {b.status === 'released'
                          ? <StatusBadge tone="neutral">{t('status_released')}</StatusBadge>
                          : <span className="num">{formatAd(b.releaseDate, locale)}</span>}
                      </td>
                      <td className="px-4 py-2 text-right num whitespace-nowrap">{t('used_of_held', { used: formatCount(b.roomNightsPicked, locale), held: formatCount(b.roomNightsHeld, locale) })}</td>
                      <td className="px-4 py-2 text-right num">{formatCount(b.reservations, locale)}</td>
                      <td className="px-4 py-2 text-right whitespace-nowrap">
                        {b.deposits.scheduled === null
                          ? <span className="text-muted-foreground">{t('no_schedule')}</span>
                          : b.deposits.overdue
                            ? <StatusBadge tone="danger"><span className="num">{t('overdue_amount', { amount: money(b.deposits.overdue) })}</span></StatusBadge>
                            : <span className="num">{money(b.deposits.outstanding)}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

      {props.createBlock && (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent className="
            w-full gap-0 overflow-y-auto
            sm:max-w-2xl
          "
          >
            {open && (
              <GroupBlockForm
                property={props.property}
                choices={props.choices}
                businessDate={props.businessDate}
                horizonEnd={props.horizonEnd}
                currency={props.currency}
                submit={props.createBlock}
                submissionKey={key}
                prefill={props.prefill ?? undefined}
                onDone={async (id) => {
                  if (props.prefill && props.linkEvent) {
                    await props.linkEvent({ ...props.property, idempotencyKey: crypto.randomUUID(), input: { id: props.prefill.eventId, groupBlockId: id } });
                  }
                  setOpen(false);
                  router.push(`${base}/${id}`);
                }}
              />
            )}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}

/** What a block started from an event begins with. */
export type GroupPrefill = { name: string; arrival: string; departure: string; contactName: string; contactEmail: string | null; contactPhone: string | null };

type RoomRow = { key: string; roomTypeId: string; rate: string; counts: Record<string, string> };

/**
 * The block's terms and its rooms by type and night, for a new block or a change to one (`block`). A released
 * block keeps its rooms and dates: only its name, contact and notes change.
 */
export function GroupBlockForm(props: {
  property: PropertyRef;
  choices: GroupChoices;
  businessDate: string;
  horizonEnd: string;
  currency: string;
  block?: GroupBlockDetail;
  /** A new block's name, nights and contact, from the event it is started from. */
  prefill?: GroupPrefill;
  submit: PropertyAction;
  submissionKey: string;
  onDone: (id: string) => void | Promise<void>;
}) {
  const t = useTranslations('Groups');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const nightLabel = useNightLabel();
  const block = props.block;
  const released = block?.status === 'released';
  const prefill = props.prefill;
  const [values, setValues] = useState(() => ({
    name: block?.name ?? prefill?.name ?? '',
    ratePlanId: block?.ratePlanId ?? props.choices.plans[0]?.id ?? '',
    arrival: block?.arrival ?? prefill?.arrival ?? addDays(props.businessDate, 14),
    departure: block?.departure ?? prefill?.departure ?? addDays(props.businessDate, 16),
    releaseDate: block?.releaseDate ?? defaultCutOff(props.businessDate, prefill?.arrival ?? addDays(props.businessDate, 14)),
    contactName: block?.contactName ?? prefill?.contactName ?? '',
    contactEmail: block?.contactEmail ?? prefill?.contactEmail ?? '',
    contactPhone: block?.contactPhone ?? prefill?.contactPhone ?? '',
    notes: block?.notes ?? '',
  }));
  // A new group's cut-off follows its arrival until someone sets it by hand
  const [cutOffSet, setCutOffSet] = useState(Boolean(block));
  const [rows, setRows] = useState<RoomRow[]>(() => (block
    ? block.rooms.map(r => ({ key: r.roomTypeId, roomTypeId: r.roomTypeId, rate: r.rate, counts: Object.fromEntries(r.nights.map(n => [n.night, String(n.held)])) }))
    : props.choices.types.slice(0, 1).map(type => ({ key: type.id, roomTypeId: type.id, rate: '', counts: {} }))));
  const nights = values.departure > values.arrival ? Math.min(daysBetween(values.arrival, values.departure), MAX_GROUP_NIGHTS) : 0;
  const dates = Array.from({ length: nights }, (_, i) => addDays(values.arrival, i));
  // Rooms the block's reservations use, per type and night: a count can't go below it
  const usedOf = (typeId: string, night: string) => block?.rooms.find(r => r.roomTypeId === typeId)?.nights.find(n => n.night === night)?.picked ?? 0;
  const typeOf = (id: string) => props.choices.types.find(x => x.id === id);
  const input = () => ({
    ...(block ? { id: block.id, version: block.version } : {}),
    ...values,
    rooms: rows.map(r => ({ roomTypeId: r.roomTypeId, rate: r.rate, counts: dates.map(d => Number.parseInt(r.counts[d] ?? '0', 10) || 0) })),
  });
  const form = useActionForm(
    block ? UpdateGroupBlockInput : CreateGroupBlockInput,
    data => props.submit({ ...props.property, input: data, idempotencyKey: props.submissionKey }),
    result => props.onDone(block?.id ?? (result.data as { id: string }).id),
    {
      detailKeys: ['nights', 'date'],
      explain: (field, reason, detail) => {
        if (field === 'name') {
          return t('error_name');
        }
        if (field === 'releaseDate') {
          return reason === 'past' ? t('error_release_past') : t('error_release_before');
        }
        if (field === 'departure') {
          return reason === 'beyond_horizon' ? t('error_horizon', { date: formatAd(detail.date?.[0] ?? props.horizonEnd, locale) }) : t('error_departure', { max: MAX_GROUP_NIGHTS });
        }
        if (field === 'arrival') {
          return t('error_arrival_past');
        }
        if (field === 'contactEmail') {
          return t('error_email');
        }
        if (/^rooms\.\d+\.rate$/.test(field)) {
          return t('error_rate');
        }
        if (field === 'rooms') {
          return reason === 'below_picked' ? undefined : t('error_rooms');
        }
        return undefined;
      },
      summary: (errors) => {
        const short = (errors.nights ?? []).map(n => formatAd(n, locale)).join(', ');
        if (errors.rooms?.[0] === 'below_picked') {
          return t('error_below_picked', { nights: short });
        }
        if (errors.roomTypeId?.[0] && errors.nights) {
          return t('error_not_free', { type: typeOf(errors.roomTypeId[0])?.code ?? '', nights: short });
        }
        if (errors.status?.[0] === 'released') {
          return t('error_released');
        }
        if (errors.version) {
          return t('error_version');
        }
        if (errors.ratePlanId?.[0] === 'unavailable') {
          return t('error_plan');
        }
        return undefined;
      },
    },
  );
  const err = form.fieldErrors;
  const set = (field: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const value = event.target.value;
    if (field === 'releaseDate') {
      setCutOffSet(true);
    }
    setValues(v => ({
      ...v,
      [field]: value,
      ...(field === 'arrival' && !cutOffSet && value && { releaseDate: defaultCutOff(props.businessDate, value) }),
    }));
  };
  const cutOffValid = values.releaseDate >= props.businessDate && values.releaseDate < values.arrival;
  const setRow = (key: string, change: Partial<RoomRow>) => setRows(all => all.map(r => (r.key === key ? { ...r, ...change } : r)));
  const unused = props.choices.types.filter(type => !rows.some(r => r.roomTypeId === type.id));
  const totals = dates.map(d => rows.reduce((sum, r) => sum + (Number.parseInt(r.counts[d] ?? '0', 10) || 0), 0));

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit(input());
      }}
    >
      <SheetHeader className="px-5 pt-5 pb-4">
        <SheetTitle>{block ? t('edit_group') : t('new_group')}</SheetTitle>
        <SheetDescription>{released ? t('edit_released_description') : t('form_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-5 px-5 pb-5">
        <div className="
          grid gap-3
          sm:grid-cols-2
        "
        >
          <Field id="g-name" label={t('name')} error={err.name} required>
            <Input id="g-name" value={values.name} onChange={set('name')} placeholder={t('name_placeholder')} aria-required {...describedBy('g-name', err.name)} />
          </Field>
          <Field id="g-plan" label={t('plan')} hint={t('plan_hint')} error={err.ratePlanId}>
            <select id="g-plan" className={selectClass} value={values.ratePlanId} disabled={released} onChange={set('ratePlanId')} {...describedBy('g-plan', err.ratePlanId, true)}>
              {props.choices.plans.map(p => <option key={p.id} value={p.id}>{`${p.code} · ${p.name}`}</option>)}
            </select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field id="g-arrival" label={t('arrival')} error={err.arrival}>
            <Input id="g-arrival" type="date" className="num" min={addDays(props.businessDate, 1)} max={props.horizonEnd} value={values.arrival} disabled={released} onChange={set('arrival')} {...describedBy('g-arrival', err.arrival)} />
          </Field>
          <Field id="g-departure" label={t('departure')} error={err.departure}>
            <Input id="g-departure" type="date" className="num" min={addDays(values.arrival, 1)} max={props.horizonEnd} value={values.departure} disabled={released} onChange={set('departure')} {...describedBy('g-departure', err.departure)} />
          </Field>
          <Field
            id="g-release"
            className="col-span-2 space-y-1.5"
            label={t('release_date')}
            hint={cutOffValid
              ? t('release_hint', { date: formatAd(values.releaseDate, locale), next: formatAd(addDays(values.releaseDate, 1), locale) })
              : t('release_hint_plain')}
            error={err.releaseDate}
          >
            <Input
              id="g-release"
              type="date"
              className="w-[calc(50%-0.375rem)] num"
              min={props.businessDate}
              max={addDays(values.arrival, -1)}
              value={values.releaseDate}
              disabled={released}
              onChange={set('releaseDate')}
              {...describedBy('g-release', err.releaseDate, true)}
            />
          </Field>
        </div>

        <fieldset className="space-y-2" disabled={released}>
          <legend className="text-sm font-medium">{t('rooms_legend')}</legend>
          <p className="text-xs text-muted-foreground">{block ? t('rooms_hint_edit') : t('rooms_hint')}</p>
          {nights === 0
            ? <p className="text-sm text-muted-foreground">{t('rooms_need_dates')}</p>
            : (
                <div className="
                  w-fit max-w-full overflow-x-auto rounded-md border
                "
                >
                  <table className="text-sm">
                    <thead className="border-b text-xs text-muted-foreground">
                      <tr>
                        <th
                          scope="col"
                          className="
                            sticky left-0 bg-card px-3 py-2 text-left
                            font-medium
                          "
                        >
                          {t('room_type')}
                        </th>
                        <th
                          scope="col"
                          className="px-3 py-2 text-left font-medium"
                        >
                          {t('rate', { currency: props.currency })}
                        </th>
                        {dates.map((d, i) => (
                          <th
                            key={d}
                            scope="col"
                            className="
                              px-1.5 py-2 text-center font-medium
                              whitespace-nowrap
                            "
                          >
                            {nightLabel(d, i === 0 || d.endsWith('-01'))}
                          </th>
                        ))}
                        <th scope="col" className="p-2">
                          <span className="sr-only">
                            {t('remove')}
                          </span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r, index) => {
                        const type = typeOf(r.roomTypeId);
                        return (
                          <tr
                            key={r.key}
                            className="
                              border-b
                              last:border-0
                            "
                          >
                            <th
                              scope="row"
                              className="
                                sticky left-0 bg-card px-3 py-1.5 text-left
                                font-normal
                              "
                            >
                              <label className="sr-only" htmlFor={`g-type-${r.key}`}>{t('room_type')}</label>
                              <select
                                id={`g-type-${r.key}`}
                                className={cn(selectClass, 'h-8 w-28 num')}
                                value={r.roomTypeId}
                                onChange={event => setRow(r.key, { roomTypeId: event.target.value })}
                              >
                                {[type, ...unused].filter(x => x !== undefined).map(x => <option key={x.id} value={x.id}>{x.code}</option>)}
                              </select>
                            </th>
                            <td className="px-3 py-1.5">
                              <label className="sr-only" htmlFor={`g-rate-${r.key}`}>{t('rate_of', { type: type?.code ?? '' })}</label>
                              <Input
                                id={`g-rate-${r.key}`}
                                inputMode="decimal"
                                className="h-8 w-24 text-right num"
                                value={r.rate}
                                onChange={event => setRow(r.key, { rate: event.target.value })}
                                aria-invalid={err[`rooms.${index}.rate`] ? true : undefined}
                              />
                            </td>
                            {dates.map((d) => {
                              const used = usedOf(r.roomTypeId, d);
                              return (
                                <td key={d} className="px-1 py-1.5 align-top">
                                  <Input
                                    aria-label={t('count_of', { type: type?.code ?? '', night: formatAd(d, locale) })}
                                    aria-describedby={used > 0 ? `g-used-${r.key}-${d}` : undefined}
                                    inputMode="numeric"
                                    className="h-8 w-12 px-1 text-center num"
                                    value={r.counts[d] ?? ''}
                                    placeholder="0"
                                    onChange={event => setRow(r.key, { counts: { ...r.counts, [d]: event.target.value.replace(/\D/g, '').slice(0, 3) } })}
                                  />
                                  {used > 0 && (
                                    <span
                                      id={`g-used-${r.key}-${d}`}
                                      className="
                                        mt-0.5 block text-center num text-xs
                                        text-muted-foreground
                                      "
                                    >
                                      {t('used_title', { used: formatCount(used, locale) })}
                                    </span>
                                  )}
                                </td>
                              );
                            })}
                            <td className="px-2 py-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={rows.length === 1}
                                onClick={() => setRows(all => all.filter(x => x.key !== r.key))}
                              >
                                {t('remove')}
                                <span className="sr-only">{` ${type?.code ?? ''}`}</span>
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot className="border-t text-xs text-muted-foreground">
                      <tr>
                        <th
                          scope="row"
                          colSpan={2}
                          className="
                            sticky left-0 bg-card px-3 py-2 text-left
                            font-medium
                          "
                        >
                          {t('total_rooms')}
                        </th>
                        {totals.map((n, i) => (
                          <td
                            key={dates[i]}
                            className="px-1 py-2 text-center num"
                          >
                            {formatCount(n, locale)}
                          </td>
                        ))}
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
          {err.rooms && <p className="text-xs text-destructive">{err.rooms}</p>}
          {Object.keys(err).some(field => /^rooms\.\d+\.rate$/.test(field)) && (
            <p className="text-xs text-destructive">
              {t('error_rate')}
            </p>
          )}
          {unused.length > 0 && rows.length < props.choices.types.length && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setRows(all => [...all, { key: crypto.randomUUID(), roomTypeId: unused[0]!.id, rate: '', counts: {} }])}
            >
              {t('add_type')}
            </Button>
          )}
        </fieldset>

        <fieldset className="
          grid gap-3 border-t pt-4
          sm:grid-cols-3
        "
        >
          <legend className="sr-only">{t('contact_legend')}</legend>
          <Field id="g-contact" label={t('contact_name')}>
            <Input id="g-contact" value={values.contactName} onChange={set('contactName')} />
          </Field>
          <Field id="g-email" label={t('contact_email')} hint={t('contact_email_hint')} error={err.contactEmail}>
            <Input id="g-email" type="email" value={values.contactEmail} onChange={set('contactEmail')} {...describedBy('g-email', err.contactEmail, true)} />
          </Field>
          <Field id="g-phone" label={t('contact_phone')}>
            <Input id="g-phone" type="tel" className="num" value={values.contactPhone} onChange={set('contactPhone')} />
          </Field>
        </fieldset>
        <Field id="g-notes" label={t('notes')}>
          <textarea id="g-notes" className={textareaClass} value={values.notes} onChange={set('notes')} />
        </Field>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{form.pending ? t('saving') : block ? t('save') : t('hold_rooms')}</Button>
      </SheetFooter>
    </form>
  );
}
