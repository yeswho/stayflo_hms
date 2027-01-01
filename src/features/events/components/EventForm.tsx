'use client';

import type { EventSlot, EventType, VenueLayout } from '../model';
import type { EventDetail, EventFormOptions } from '../queries';
import type { LineDraft, MealDraft, TermsDraft } from './drafts';
import type { EventActions, PropertyRef } from './types';
import { Plus, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass, textareaClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useTaxIdKind } from '@/hooks/useTaxIdKind';
import { useRouter } from '@/libs/I18nNavigation';
import { addDays, localInstant } from '@/utils/BusinessDate';
import { cn } from '@/utils/Helpers';
import { formatAd } from '@/utils/nepali-date';
import { peakUse } from '../equipmentUse';
import { bill } from '../eventBilling';
import { EVENT_SLOTS, EVENT_TYPES, EventFields, EXTRAS_OPEN_FOR, MAX_DAY_SESSIONS, MAX_EVENT_DAYS, SLOT_TIMES, VENUE_LAYOUTS } from '../model';
import { ChargesSection } from './ChargesSection';
import { discountDraft, discountInput, lineDrafts, lineInput, mealDrafts, mealInput, NO_DISCOUNT, previewInput } from './drafts';
import { EventBreakdown } from './EventBreakdown';
import { MealsTable } from './MealsTable';
import { SessionEquipment } from './SessionEquipment';
import { TermsSection } from './TermsSection';

type EquipmentDraft = { itemId: string; quantity: string };
type SessionDraft = { venueId: string; slot: EventSlot; start: string; end: string; layout: VenueLayout | ''; price: string; equipment: EquipmentDraft[] };
type DayDraft = { date: string; expected: string; guaranteed: string; actual: string; sessions: SessionDraft[]; meals: MealDraft[] };
type Venue = EventFormOptions['venues'][number];

const SLOT_PRICE = { half_day: 'halfDay', full_day: 'fullDay', evening: 'evening' } as const;
const small = 'text-xs font-normal text-muted-foreground';
/** The longest tax ID the property's market takes: a Nepal PAN is 9 digits, an Indian GSTIN 15 characters. */
const TAX_ID_LENGTH = { pan: 9, gstin: 15, tax_id: 20 } as const;

/** The venue's default price for a slot, or what was typed when it has none (or the slot is custom). */
function slotPrice(venue: Venue | undefined, slot: EventSlot, typed: string) {
  return slot === 'custom' ? typed : (venue?.[SLOT_PRICE[slot]] ?? typed);
}

function newSession(venues: Venue[]): SessionDraft {
  const venue = venues.find(v => v.isActive);
  const layout = VENUE_LAYOUTS.find(l => venue?.capacities[l]) ?? '';
  return { venueId: venue?.id ?? '', slot: 'full_day', ...SLOT_TIMES.full_day, layout, price: slotPrice(venue, 'full_day', ''), equipment: [] };
}

const toNumber = (value: string) => (value.trim() === '' ? Number.NaN : Number(value));

/**
 * The one event screen (Units 14.2–14.3, FR-27.1–27.3): what the event is, who organises it and whom to
 * call, its days with headcounts, each day's venue sessions and meals, packages and extras, the discount and
 * cancellation terms, and notes. The same screen serves every type; the type only opens the packages and
 * extras by default. Overlaps and over-capacity are warned on the page after saving; only a clash between
 * two confirmed events is refused.
 */
export function EventForm(props: {
  property: PropertyRef;
  options: EventFormOptions;
  businessDate: string;
  currency: string;
  event: EventDetail | null;
  actions: EventActions | null;
  /** May give discounts above the front desk limit (`event.discount`). */
  canDiscountMore?: boolean;
  onSaved?: () => void;
}) {
  const t = useTranslations('Events');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const taxIdKind = useTaxIdKind();
  const venues = props.options.venues;
  const initial = props.event?.fields;
  const [values, setValues] = useState({
    name: initial?.name ?? '',
    type: (initial?.type ?? 'training') as EventType,
    companyAccountId: initial?.companyAccountId ?? '',
    organiserName: initial?.organiserName ?? '',
    organiserPan: initial?.organiserPan ?? '',
    contactName: initial?.contactName ?? '',
    contactPhone: initial?.contactPhone ?? '',
    contactEmail: initial?.contactEmail ?? '',
    notes: initial?.notes ?? '',
    specialRequests: initial?.specialRequests ?? '',
  });
  const [days, setDays] = useState<DayDraft[]>(() => (initial
    ? initial.days.map(d => ({ date: d.date, expected: String(d.expected), guaranteed: String(d.guaranteed), actual: d.actual === null ? '' : String(d.actual), sessions: d.sessions.map(s => ({ ...s, equipment: s.equipment.map(e => ({ itemId: e.itemId, quantity: String(e.quantity) })) })), meals: mealDrafts(d.meals) }))
    : [{ date: props.businessDate, expected: '', guaranteed: '', actual: '', sessions: [newSession(venues)], meals: [] }]));
  const [lines, setLines] = useState<LineDraft[]>(() => (initial ? lineDrafts(initial.lines) : []));
  const [chargesOpen, setChargesOpen] = useState(() => (initial?.lines.length ?? 0) > 0 || EXTRAS_OPEN_FOR.includes(initial?.type ?? 'training'));
  const [terms, setTerms] = useState<TermsDraft>(() => ({
    discount: initial ? discountDraft(initial.discount) : NO_DISCOUNT,
    freeCancelUntil: initial?.freeCancelUntil ?? '',
    cancelFee: initial?.cancelFee ?? props.options.terms.cancelFee,
  }));
  const [saved, setSaved] = useState(false);
  const readOnly = props.actions === null;

  const form = useActionForm(EventFields, input => props.event
    ? props.actions!.update({ ...props.property, idempotencyKey: crypto.randomUUID(), input: { id: props.event.id, version: props.event.version, event: input } })
    : props.actions!.create({ ...props.property, idempotencyKey: crypto.randomUUID(), input }), (result) => {
    const data = result.data as { id: string };
    if (props.event) {
      setSaved(true);
      router.refresh();
    } else {
      router.push(`/dashboard/${props.property.propertySlug}/events/${data.id}`);
    }
    props.onSaved?.();
  }, {
    detailKeys: ['eventNo', 'eventName', 'venue', 'date', 'businessDate', 'limit', 'item', 'owned'],
    explain: (field, reason) => {
      const leaf = field.split('.').at(-1)!;
      if (/^days\.\d+\.meals\./.test(field)) {
        if (leaf === 'menuItemId') {
          return t(reason === 'not_catering' ? 'error_meal_not_catering' : reason === 'inactive' ? 'error_meal_inactive' : 'error_meal');
        }
        return t(leaf === 'time' ? 'error_time' : leaf === 'plates' ? 'error_plates' : 'error_meal_note');
      }
      if (field.startsWith('lines.') || field.startsWith('discount.') || field.startsWith('cancelFee.')) {
        const own: Record<string, string> = { description: 'error_line_description', chargeCodeId: 'error_charge_code', quantity: 'error_quantity', price: 'error_price', dates: 'error_package_days', reason: 'error_discount_reason' };
        if (leaf === 'value') {
          return t(field.startsWith('cancelFee.') ? 'error_fee_value' : 'error_discount_value');
        }
        return own[leaf] ? t(own[leaf] as 'error_price') : undefined;
      }
      if (field === 'freeCancelUntil') {
        return t('error_day');
      }
      if (/^days\.\d+\.sessions\.\d+\.equipment\./.test(field)) {
        if (leaf === 'itemId') {
          return t(reason === 'inactive' ? 'error_equipment_inactive' : 'error_equipment_item');
        }
        return t(reason === 'short' ? 'error_equipment_short_line' : 'error_equipment_quantity');
      }
      if (field.startsWith('days.')) {
        if (leaf === 'date') {
          return t(reason === 'past' ? 'error_day_past' : 'error_day');
        }
        if (leaf === 'actual' && reason === 'future') {
          return t('error_actual_future');
        }
        if (['expected', 'guaranteed', 'actual'].includes(leaf)) {
          return t('error_headcount');
        }
        if (leaf === 'venueId') {
          return t(reason === 'inactive' ? 'error_venue_inactive' : 'error_venue');
        }
        if (leaf === 'layout') {
          return t(reason === 'not_offered' ? 'error_layout_not_offered' : 'error_layout');
        }
        if (leaf === 'start' || leaf === 'end') {
          return t(reason === 'overlap' ? 'error_session_overlap' : 'error_time');
        }
        if (leaf === 'price') {
          return t('error_price');
        }
      }
      if (field === 'organiserPan') {
        return t('error_pan', { kind: taxIdKind });
      }
      const own: Record<string, string> = { name: 'error_name', organiserName: 'error_organiser', contactName: 'error_contact', contactEmail: 'error_email', companyAccountId: 'error_company' };
      return own[field] ? t(own[field] as 'error_name') : undefined;
    },
    summary: (errors) => {
      if (errors.venueId?.[0] === 'taken') {
        return errors.eventNo
          ? t('error_taken_by', { venue: errors.venue?.[0] ?? '', no: errors.eventNo[0] ?? '', name: errors.eventName?.[0] ?? '', date: errors.date?.[0] ? formatAd(errors.date[0], locale) : '' })
          : t('error_taken');
      }
      if (errors.equipment?.[0] === 'short') {
        return errors.item
          ? t(errors.eventNo ? 'error_equipment_short_by' : 'error_equipment_short', { item: errors.item[0] ?? '', owned: errors.owned?.[0] ?? '', no: errors.eventNo?.[0] ?? '', name: errors.eventName?.[0] ?? '', date: errors.date?.[0] ? formatAd(errors.date[0], locale) : '' })
          : t('error_equipment_taken');
      }
      if (errors.status) {
        return t('error_over');
      }
      if (errors.discount?.[0] === 'over_limit') {
        return t('error_over_limit', { limit: errors.limit?.[0] ?? '' });
      }
      return undefined;
    },
  });
  const err = form.fieldErrors;

  const set = (key: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    setSaved(false);
    setValues(current => ({ ...current, [key]: event.target.value }));
  };
  const setDay = (d: number, patch: Partial<DayDraft>) => {
    setSaved(false);
    setDays(current => current.map((day, i) => (i === d ? { ...day, ...patch } : day)));
  };
  const setSession = (d: number, s: number, patch: Partial<SessionDraft>) => setDay(d, { sessions: days[d]!.sessions.map((session, j) => (j === s ? { ...session, ...patch } : session)) });
  const setEquipment = (d: number, s: number, equipment: EquipmentDraft[]) => setSession(d, s, { equipment });
  // What is free of an item during a session: owned, less the most that other events' sessions and this
  // event's other sessions book at one moment during it (the arithmetic the service refuses with)
  const sessionTimes = (date: string, session: SessionDraft) => {
    const startsAt = localInstant(date, session.start, props.options.timezone);
    const endsAt = localInstant(session.end > session.start ? date : addDays(date, 1), session.end, props.options.timezone);
    return { startsAt, endsAt };
  };
  const freeOf = (d: number, s: number, itemId: string) => {
    const item = props.options.equipment.find(i => i.id === itemId);
    if (!item) {
      return null;
    }
    const at = sessionTimes(days[d]!.date, days[d]!.sessions[s]!);
    const mine = days.flatMap((day, dd) => day.sessions.flatMap((other, ss) => (dd === d && ss === s
      ? []
      : other.equipment.filter(e => e.itemId === itemId).map(e => ({ ...sessionTimes(day.date, other), quantity: Number(e.quantity) || 0 })))));
    const theirs = props.options.bookings.filter(b => b.itemId === itemId).map(b => ({ startsAt: new Date(b.startsAt), endsAt: new Date(b.endsAt), quantity: b.quantity }));
    const overlapping = props.options.bookings.filter(b => b.itemId === itemId && new Date(b.startsAt) < at.endsAt && at.startsAt < new Date(b.endsAt));
    return { owned: item.quantity, free: Math.max(0, item.quantity - peakUse({ ...at, quantity: 0 }, [...mine, ...theirs])), others: [...new Map(overlapping.map(b => [b.eventNo, b])).values()] };
  };
  const chooseVenue = (d: number, s: number, venueId: string) => {
    const venue = venues.find(v => v.id === venueId);
    const session = days[d]!.sessions[s]!;
    const layout = session.layout && venue?.capacities[session.layout] ? session.layout : (VENUE_LAYOUTS.find(l => venue?.capacities[l]) ?? '');
    setSession(d, s, { venueId, layout, price: slotPrice(venue, session.slot, session.price) });
  };
  const chooseSlot = (d: number, s: number, slot: EventSlot) => {
    const session = days[d]!.sessions[s]!;
    const venue = venues.find(v => v.id === session.venueId);
    setSession(d, s, { slot, ...(slot === 'custom' ? {} : SLOT_TIMES[slot]), price: slotPrice(venue, slot, session.price) });
  };
  const focusLater = (id: string) => requestAnimationFrame(() => document.getElementById(id)?.focus());
  const addDay = () => {
    const last = days.at(-1)!;
    const date = addDays(last.date, 1);
    setDays([...days, { ...last, date, actual: '', sessions: last.sessions.map(s => ({ ...s, equipment: s.equipment.map(e => ({ ...e })) })), meals: last.meals.map(m => ({ ...m })) }]);
    // A package that covers every day so far covers the new one too
    setLines(lines.map(l => (l.kind === 'package' && l.dates.length === days.length ? { ...l, dates: [...l.dates, date] } : l)));
    focusLater(`e-day-${days.length}-date`);
  };
  const storedMeals = initial?.days.flatMap(d => d.meals.map(m => ({ ...m, date: d.date }))) ?? [];
  const kept = new Map(storedMeals.filter(m => !props.options.catering.some(c => c.id === m.menuItemId)).map(m => [m.menuItemId, { name: m.name, price: m.price }]));
  const preview = bill(previewInput(days, lines, terms.discount, props.options, props.currency, new Map(storedMeals.map(m => [`${m.date}|${m.menuItemId}`, { price: m.price, name: m.name }]))));
  const dates = days.map(d => d.date);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    form.submit({
      ...values,
      companyAccountId: values.companyAccountId || null,
      days: days.map(d => ({
        date: d.date,
        expected: toNumber(d.expected),
        guaranteed: toNumber(d.guaranteed),
        actual: d.actual.trim() === '' ? null : toNumber(d.actual),
        sessions: d.sessions.map(s => ({ ...s, equipment: s.equipment.map(e => ({ itemId: e.itemId, quantity: toNumber(e.quantity) })) })),
        meals: d.meals.map(mealInput),
      })),
      lines: lines.map(lineInput),
      discount: discountInput(terms.discount),
      freeCancelUntil: terms.freeCancelUntil || null,
      cancelFee: terms.cancelFee,
    });
  };
  const company = props.options.companies.find(c => c.id === values.companyAccountId);

  return (
    <form onSubmit={submit} noValidate aria-labelledby="event-form-heading">
      <h2 id="event-form-heading" className="sr-only">{t('form_title')}</h2>
      <fieldset disabled={readOnly} className="space-y-10">
        <section aria-labelledby="e-what" className="space-y-3">
          <h3 id="e-what" className="text-base font-semibold">{t('section_event')}</h3>
          <div className="
            grid gap-3 rounded-md border bg-card p-4
            sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]
          "
          >
            <Field id="e-name" label={t('field_name')} error={err.name}>
              <Input id="e-name" autoFocus={!props.event} maxLength={120} value={values.name} onChange={set('name')} placeholder={t('name_example')} {...describedBy('e-name', err.name)} />
            </Field>
            <Field id="e-type" label={t('field_type')}>
              <select
                id="e-type"
                className={selectClass}
                value={values.type}
                onChange={(event) => {
                  set('type')(event);
                  if (EXTRAS_OPEN_FOR.includes(event.target.value as EventType)) {
                    setChargesOpen(true);
                  }
                }}
              >
                {EVENT_TYPES.map(type => <option key={type} value={type}>{t(`type_${type}`)}</option>)}
              </select>
            </Field>
          </div>
        </section>

        <section aria-labelledby="e-who" className="space-y-3">
          <h3 id="e-who" className="text-base font-semibold">{t('section_organiser')}</h3>
          <div className="
            grid gap-x-3 gap-y-5 rounded-md border bg-card p-4
            sm:grid-cols-3
          "
          >
            <Field id="e-company" label={t('field_company')} hint={t('company_hint')} error={err.companyAccountId}>
              <select id="e-company" className={selectClass} value={values.companyAccountId} onChange={set('companyAccountId')} {...describedBy('e-company', err.companyAccountId, true)}>
                <option value="">{t('company_none')}</option>
                {props.options.companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field id="e-organiser" label={t('field_organiser')} error={err.organiserName}>
              <Input id="e-organiser" maxLength={120} value={values.organiserName} placeholder={company?.name ?? t('organiser_example')} onChange={set('organiserName')} {...describedBy('e-organiser', err.organiserName)} />
            </Field>
            <Field id="e-pan" label={t('field_pan', { kind: taxIdKind })} hint={t('pan_hint', { kind: taxIdKind })} error={err.organiserPan}>
              <Input
                id="e-pan"
                className="num uppercase"
                maxLength={TAX_ID_LENGTH[taxIdKind]}
                inputMode={taxIdKind === 'pan' ? 'numeric' : undefined}
                value={values.organiserPan}
                placeholder={company?.taxId ?? ''}
                onChange={set('organiserPan')}
                {...describedBy('e-pan', err.organiserPan, true)}
              />
            </Field>
            <Field id="e-contact" label={t('field_contact')} error={err.contactName}>
              <Input id="e-contact" maxLength={120} autoComplete="off" value={values.contactName} onChange={set('contactName')} {...describedBy('e-contact', err.contactName)} />
            </Field>
            <Field id="e-phone" label={t('field_phone')} error={err.contactPhone}>
              <Input id="e-phone" className="num" type="tel" maxLength={40} autoComplete="off" value={values.contactPhone} onChange={set('contactPhone')} {...describedBy('e-phone', err.contactPhone)} />
            </Field>
            <Field id="e-email" label={t('field_email')} error={err.contactEmail}>
              <Input id="e-email" type="email" maxLength={254} autoComplete="off" value={values.contactEmail} onChange={set('contactEmail')} {...describedBy('e-email', err.contactEmail)} />
            </Field>
          </div>
        </section>

        <section aria-labelledby="e-days" className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h3 id="e-days" className="text-base font-semibold">{t('section_days')}</h3>
              <p className="text-sm text-muted-foreground">{t('days_hint', { currency: props.currency })}</p>
            </div>
            {!readOnly && (
              <Button type="button" size="sm" variant="outline" disabled={days.length >= MAX_EVENT_DAYS} onClick={addDay}>
                <Plus aria-hidden="true" />
                {t('add_day')}
              </Button>
            )}
          </div>
          <ol className="divide-y rounded-md border bg-card">
            {days.map((day, d) => {
              const id = `e-day-${d}`;
              const future = day.date > props.businessDate;
              return (
                // Days have no id of their own while editing: the position is the identity
                // eslint-disable-next-line react/no-array-index-key
                <li key={d} className="space-y-3 p-4" aria-label={t('day_n', { n: d + 1 })}>
                  <div className="flex flex-wrap items-end gap-3">
                    <Field
                      id={`${id}-date`}
                      label={t('field_date')}
                      error={err[`days.${d}.date`]}
                      className="w-40 space-y-1.5"
                    >
                      <Input id={`${id}-date`} type="date" className="num" value={day.date} onChange={event => setDay(d, { date: event.target.value })} {...describedBy(`${id}-date`, err[`days.${d}.date`])} />
                    </Field>
                    {(['expected', 'guaranteed', 'actual'] as const).map(key => (
                      <Field
                        key={key}
                        id={`${id}-${key}`}
                        label={t(`field_${key}`)}
                        error={err[`days.${d}.${key}`]}
                        className="w-28 space-y-1.5"
                      >
                        <Input
                          id={`${id}-${key}`}
                          className="text-right num"
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={10000}
                          disabled={key === 'actual' && future}
                          title={key === 'actual' && future ? t('actual_later') : undefined}
                          value={day[key]}
                          onChange={event => setDay(d, { [key]: event.target.value })}
                          {...describedBy(`${id}-${key}`, err[`days.${d}.${key}`])}
                        />
                      </Field>
                    ))}
                    {!readOnly && days.length > 1 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="
                          ml-auto text-muted-foreground
                          hover:text-foreground
                        "
                        onClick={() => {
                          setDays(days.filter((_, i) => i !== d));
                          focusLater('e-days');
                        }}
                      >
                        {t('remove_day', { date: formatAd(day.date, locale) })}
                      </Button>
                    )}
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <caption className="sr-only">{t('sessions_of', { date: formatAd(day.date, locale) })}</caption>
                      <thead>
                        <tr className="border-b">
                          <th scope="col" className={cn(small, 'pb-1')}>{t('field_venue')}</th>
                          <th scope="col" className={cn(small, 'pb-1')}>{t('field_slot')}</th>
                          <th scope="col" className={cn(small, 'pb-1')}>{t('field_start')}</th>
                          <th scope="col" className={cn(small, 'pb-1')}>{t('field_end')}</th>
                          <th scope="col" className={cn(small, 'pb-1')}>{t('field_layout')}</th>
                          <th scope="col" className={cn(small, 'pb-1 text-right')}>{t('field_price', { currency: props.currency })}</th>
                          {!readOnly && (
                            <th scope="col">
                              <span className="sr-only">
                                {t('column_actions')}
                              </span>
                            </th>
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {day.sessions.map((session, s) => {
                          const sid = `${id}-s${s}`;
                          const path = `days.${d}.sessions.${s}`;
                          const venue = venues.find(v => v.id === session.venueId);
                          const rowErrors = ['venueId', 'slot', 'start', 'end', 'layout', 'price'].map(f => err[`${path}.${f}`]).filter(Boolean);
                          const overnight = session.end <= session.start;
                          return (
                          // eslint-disable-next-line react/no-array-index-key
                            <tr key={s} className="align-top">
                              <td className="py-1.5 pr-2">
                                <Label
                                  htmlFor={`${sid}-venue`}
                                  className="sr-only"
                                >
                                  {t('field_venue')}
                                </Label>
                                <select
                                  id={`${sid}-venue`}
                                  className={cn(selectClass, `min-w-36`)}
                                  value={session.venueId}
                                  onChange={event => chooseVenue(d, s, event.target.value)}
                                  aria-invalid={err[`${path}.venueId`] ? true : undefined}
                                >
                                  {!venue && <option value="">{t('choose_venue')}</option>}
                                  {venues.filter(v => v.isActive || v.id === session.venueId).map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                                </select>
                              </td>
                              <td className="py-1.5 pr-2">
                                <Label
                                  htmlFor={`${sid}-slot`}
                                  className="sr-only"
                                >
                                  {t('field_slot')}
                                </Label>
                                <select
                                  id={`${sid}-slot`}
                                  className={cn(selectClass, `min-w-24`)}
                                  value={session.slot}
                                  onChange={event => chooseSlot(d, s, event.target.value as EventSlot)}
                                >
                                  {EVENT_SLOTS.map(slot => <option key={slot} value={slot}>{t(`slot_${slot}`)}</option>)}
                                </select>
                              </td>
                              <td className="py-1.5 pr-2">
                                <Label
                                  htmlFor={`${sid}-start`}
                                  className="sr-only"
                                >
                                  {t('field_start')}
                                </Label>
                                <Input
                                  id={`${sid}-start`}
                                  type="time"
                                  className="w-24 num"
                                  value={session.start}
                                  onChange={event => setSession(d, s, { start: event.target.value, slot: 'custom' })}
                                  aria-invalid={err[`${path}.start`] ? true : undefined}
                                />
                              </td>
                              <td className="py-1.5 pr-2">
                                <Label
                                  htmlFor={`${sid}-end`}
                                  className="sr-only"
                                >
                                  {t('field_end')}
                                </Label>
                                <Input
                                  id={`${sid}-end`}
                                  type="time"
                                  className="w-24 num"
                                  value={session.end}
                                  onChange={event => setSession(d, s, { end: event.target.value, slot: 'custom' })}
                                  aria-invalid={err[`${path}.end`] ? true : undefined}
                                  aria-describedby={overnight ? `${sid}-overnight` : undefined}
                                />
                                {overnight && (
                                  <p
                                    id={`${sid}-overnight`}
                                    className="
                                      mt-1 text-xs text-muted-foreground
                                    "
                                  >
                                    {t('next_day')}
                                  </p>
                                )}
                              </td>
                              <td className="py-1.5 pr-2">
                                <Label
                                  htmlFor={`${sid}-layout`}
                                  className="sr-only"
                                >
                                  {t('field_layout')}
                                </Label>
                                <select
                                  id={`${sid}-layout`}
                                  className={cn(selectClass, `min-w-32`)}
                                  value={session.layout}
                                  onChange={event => setSession(d, s, { layout: event.target.value as VenueLayout })}
                                  aria-invalid={err[`${path}.layout`] ? true : undefined}
                                >
                                  {!session.layout && <option value="">{t('choose_layout')}</option>}
                                  {VENUE_LAYOUTS.filter(l => venue?.capacities[l]).map(l => <option key={l} value={l}>{t('layout_seats', { layout: t(`layout_${l}`), seats: venue!.capacities[l]! })}</option>)}
                                </select>
                              </td>
                              <td className="py-1.5 pr-2">
                                <Label
                                  htmlFor={`${sid}-price`}
                                  className="sr-only"
                                >
                                  {t('field_price', { currency: props.currency })}
                                </Label>
                                <Input
                                  id={`${sid}-price`}
                                  className="w-28 text-right num"
                                  inputMode="decimal"
                                  value={session.price}
                                  onChange={event => setSession(d, s, { price: event.target.value })}
                                  aria-invalid={err[`${path}.price`] ? true : undefined}
                                />
                                {rowErrors.length > 0 && (
                                  <p
                                    role="alert"
                                    className="mt-1 text-xs text-destructive"
                                  >
                                    {rowErrors.join(' ')}
                                  </p>
                                )}
                              </td>
                              {!readOnly && (
                                <td className="py-1.5 text-right">
                                  <Button
                                    type="button"
                                    variant="ghost"
                                    size="icon"
                                    disabled={day.sessions.length === 1}
                                    aria-label={t('remove_session', { venue: venue?.name ?? '', start: session.start })}
                                    onClick={() => {
                                      setDay(d, { sessions: day.sessions.filter((_, j) => j !== s) });
                                      focusLater(`${id}-add-session`);
                                    }}
                                  >
                                    <X aria-hidden="true" />
                                  </Button>
                                </td>
                              )}
                            </tr>
                          );
                        }).flatMap((row, s) => (props.options.equipment.length === 0 && day.sessions[s]!.equipment.length === 0
                          ? [row]
                          : [
                              row,
                              // eslint-disable-next-line react/no-array-index-key
                              <tr key={`${s}-equipment`}>
                                <td colSpan={readOnly ? 6 : 7} className="pb-3">
                                  <SessionEquipment
                                    id={`${id}-s${s}`}
                                    path={`days.${d}.sessions.${s}.equipment`}
                                    items={props.options.equipment}
                                    lines={day.sessions[s]!.equipment}
                                    errors={err}
                                    readOnly={readOnly}
                                    freeOf={itemId => freeOf(d, s, itemId)}
                                    onChange={equipment => setEquipment(d, s, equipment)}
                                  />
                                </td>
                              </tr>,
                            ]))}
                      </tbody>
                    </table>
                  </div>
                  {!readOnly && (
                    <Button
                      id={`${id}-add-session`}
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="
                        text-muted-foreground
                        hover:text-foreground
                      "
                      disabled={day.sessions.length >= MAX_DAY_SESSIONS}
                      onClick={() => {
                        setDay(d, { sessions: [...day.sessions, newSession(venues)] });
                        focusLater(`${id}-s${day.sessions.length}-venue`);
                      }}
                    >
                      <Plus aria-hidden="true" />
                      {t('add_session')}
                    </Button>
                  )}
                  <MealsTable
                    id={id}
                    day={d}
                    date={day.date}
                    meals={day.meals}
                    defaultPlates={day.guaranteed || day.expected}
                    catering={props.options.catering}
                    kept={kept}
                    propertySlug={props.property.propertySlug}
                    currency={props.currency}
                    errors={err}
                    readOnly={readOnly}
                    onChange={meals => setDay(d, { meals })}
                  />
                </li>
              );
            })}
          </ol>
        </section>

        <ChargesSection
          lines={lines}
          dates={dates}
          options={props.options}
          currency={props.currency}
          errors={err}
          readOnly={readOnly}
          open={chargesOpen}
          onOpen={() => {
            setChargesOpen(true);
            focusLater('e-charges-add');
          }}
          onChange={(next) => {
            setSaved(false);
            setLines(next);
          }}
        />

        <TermsSection
          terms={terms}
          preview={preview}
          firstDay={[...dates].sort()[0] ?? ''}
          defaults={props.options.terms}
          canDiscountMore={props.canDiscountMore ?? false}
          currency={props.currency}
          errors={err}
          onChange={(next) => {
            setSaved(false);
            setTerms(next);
          }}
        />

        <section aria-labelledby="e-notes" className="space-y-3">
          <h3 id="e-notes" className="text-base font-semibold">{t('section_notes')}</h3>
          <div className="
            grid gap-3 rounded-md border bg-card p-4
            sm:grid-cols-2
          "
          >
            <Field id="e-requests" label={t('field_requests')} hint={t('requests_hint')} error={err.specialRequests}>
              <textarea id="e-requests" className={textareaClass} maxLength={2000} value={values.specialRequests} onChange={set('specialRequests')} {...describedBy('e-requests', err.specialRequests, true)} />
            </Field>
            <Field id="e-notes-field" label={t('field_notes')} hint={t('notes_hint')} error={err.notes}>
              <textarea id="e-notes-field" className={textareaClass} maxLength={2000} value={values.notes} onChange={set('notes')} {...describedBy('e-notes-field', err.notes, true)} />
            </Field>
          </div>
        </section>

        <EventBreakdown preview={preview} days={days} lines={lines} options={props.options} currency={props.currency} businessDate={props.businessDate} />
      </fieldset>

      {!readOnly && (
        <div className="mt-8 flex flex-wrap items-center gap-3 border-t pt-4">
          <Button type="submit" pending={form.pending}>{props.event ? t('save') : t('create')}</Button>
          <p
            role="status"
            className={saved && !form.message
              ? 'text-sm'
              : `sr-only`}
          >
            {saved && !form.message ? t('saved') : ''}
          </p>
          {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        </div>
      )}
    </form>
  );
}
