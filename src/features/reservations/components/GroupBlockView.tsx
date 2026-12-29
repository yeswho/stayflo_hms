'use client';

import type { GroupBlockDetail, GroupChoices } from '../groupQueries';
import type { PropertyAction, PropertyRef } from './types';
import type { Tone } from '@/components/statusTones';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass, textareaClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { StatusBadge } from '@/components/StatusBadge';
import { STAY_TONE } from '@/components/statusTones';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatMoney, toMinor } from '@/utils/money';
import { formatAd, formatCount } from '@/utils/nepali-date';
import { GUARANTEES, MANUAL_SOURCES, MAX_GROUP_DEPOSITS, PickUpInput, ReleaseGroupBlockInput, SaveGroupDepositsInput } from '../model';
import { GroupBlockForm } from './GroupBlocks';
import { stayDates, useNightLabel } from './groupDates';

type Panel = 'edit' | 'deposits' | 'release' | 'pick_up' | null;

const DEPOSIT_TONE: Record<GroupBlockDetail['deposits']['lines'][number]['state'], Tone> = { paid: 'ok', part_paid: 'info', due: 'neutral', overdue: 'danger' };

/**
 * One group block (Unit 12.1): its rooms by type and night (used of held), the rooming list of reservations
 * picked up from it, and its deposit schedule against what was paid on its house account. Side sheets pick up
 * a reservation, change the block, set the deposits and release the rooms nobody took. The guest search
 * comes from the route (`guestPicker`), because it belongs to the guests feature.
 */
export function GroupBlockView(props: {
  property: PropertyRef;
  block: GroupBlockDetail;
  choices: GroupChoices;
  horizonEnd: string;
  /** Null without group_block.manage. */
  manage: { update: PropertyAction; release: PropertyAction; saveDeposits: PropertyAction } | null;
  /** Null without reservation.create. */
  pickUp: PropertyAction | null;
  /** Whether the viewer may open the house account (folio.read). */
  canOpenAccount: boolean;
  guestPicker: (onSelect: (guest: { id: string; name: string }) => void) => React.ReactNode;
}) {
  const t = useTranslations('Groups');
  const tr = useTranslations('Reservation');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const nightLabel = useNightLabel();
  const count = (n: number) => formatCount(n, locale);
  const router = useRouter();
  const b = props.block;
  const [panel, setPanel] = useState<Panel>(null);
  const [key, setKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const money = (decimal: string) => formatMoney(toMinor(decimal, b.currency), b.currency, locale);
  const base = `/dashboard/${props.property.propertySlug}`;
  const isOpen = b.status === 'open';
  const show = (next: Panel) => {
    setKey(crypto.randomUUID());
    setNotice(null);
    setPanel(next);
  };
  const done = (message: string) => {
    setPanel(null);
    setNotice(message);
    router.refresh();
  };
  const statuses: Record<string, string> = {
    confirmed: tr('status_confirmed'),
    checked_in: tr('status_checked_in'),
    checked_out: tr('status_checked_out'),
    cancelled: tr('status_cancelled'),
    no_show: tr('status_no_show'),
  };
  const deposits: Record<keyof typeof DEPOSIT_TONE, string> = { paid: t('deposit_paid'), part_paid: t('deposit_part_paid'), due: t('deposit_due'), overdue: t('deposit_overdue') };
  const nightTotals = b.dates.map((_, i) => b.rooms.reduce((sum, r) => ({ held: sum.held + r.nights[i]!.held, picked: sum.picked + r.nights[i]!.picked }), { held: 0, picked: 0 }));
  const unused = b.roomNightsHeld - b.roomNightsPicked;
  const active = b.reservations.filter(r => r.status !== 'cancelled' && r.status !== 'no_show').length;

  return (
    <div className="space-y-8">
      <section aria-label={t('summary')} className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <dl className="
            grid grid-cols-2 gap-x-8 gap-y-2 text-sm
            sm:grid-cols-4
          "
          >
            <div className="
              col-span-2
              sm:col-span-1
            "
            >
              <dt className="text-xs text-muted-foreground">{t('dates')}</dt>
              <dd className="num">{stayDates(b.arrival, b.departure, locale)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t('release_date')}</dt>
              <dd>
                {isOpen
                  ? <span className="num">{formatAd(b.releaseDate, locale)}</span>
                  : <StatusBadge tone="neutral">{t('status_released')}</StatusBadge>}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t('plan')}</dt>
              <dd>
                <span className="num">{b.plan.code}</span>
                <span className="ml-1.5 text-muted-foreground">{b.plan.name}</span>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">{t('contact')}</dt>
              <dd>
                {b.contactName || b.contactEmail || b.contactPhone
                  ? (
                      <>
                        {b.contactName && <span className="block">{b.contactName}</span>}
                        {b.contactEmail && (
                          <span className="
                            block text-xs break-all text-muted-foreground
                          "
                          >
                            {b.contactEmail}
                          </span>
                        )}
                        {b.contactPhone && (
                          <span className="
                            block num text-xs text-muted-foreground
                          "
                          >
                            {b.contactPhone}
                          </span>
                        )}
                      </>
                    )
                  : <span className="text-muted-foreground">{t('no_contact')}</span>}
              </dd>
            </div>
          </dl>
          <div className="flex flex-wrap gap-2">
            {props.pickUp && isOpen && <Button type="button" size="sm" onClick={() => show('pick_up')}>{t('pick_up')}</Button>}
            {props.manage && <Button type="button" size="sm" variant="outline" onClick={() => show('edit')}>{t('edit_group')}</Button>}
            {props.manage && <Button type="button" size="sm" variant="outline" onClick={() => show('deposits')}>{t('edit_deposits')}</Button>}
            {props.manage && isOpen && <Button type="button" size="sm" variant="ghost" onClick={() => show('release')}>{t('release')}</Button>}
          </div>
        </div>
        {b.notes && (
          <p className="
            max-w-prose text-sm whitespace-pre-line text-muted-foreground
          "
          >
            {b.notes}
          </p>
        )}
        <p role="status" className={notice ? 'text-sm' : 'sr-only'}>{notice}</p>
      </section>

      <section aria-labelledby="g-rooms" className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="g-rooms" className="text-sm font-medium">{t('rooms_heading')}</h2>
          <p className="num text-xs text-muted-foreground">
            {isOpen ? t('rooms_summary_open', { used: count(b.roomNightsPicked), held: count(b.roomNightsHeld), free: count(unused) }) : t('rooms_summary_released', { used: count(b.roomNightsPicked) })}
          </p>
        </div>
        <div className="
          w-fit max-w-full overflow-x-auto rounded-md border bg-card
        "
        >
          <table className="text-sm">
            <caption className="sr-only">{t('rooms_caption')}</caption>
            <thead className="border-b text-xs text-muted-foreground">
              <tr>
                <th
                  scope="col"
                  className="
                    sticky left-0 bg-card px-4 py-2 text-left font-medium
                  "
                >
                  {t('room_type')}
                </th>
                <th
                  scope="col"
                  className="px-4 py-2 text-right font-medium whitespace-nowrap"
                >
                  {t('rate_short')}
                </th>
                {b.dates.map((d, i) => (
                  <th
                    key={d}
                    scope="col"
                    className={cn(`
                      px-3 py-2 text-center font-medium whitespace-nowrap
                    `, d === b.businessDate && `text-foreground`)}
                  >
                    {nightLabel(d, i === 0 || d.endsWith('-01'))}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rooms.map(r => (
                <tr
                  key={r.roomTypeId}
                  className="
                    border-b
                    last:border-0
                  "
                >
                  <th
                    scope="row"
                    className="
                      sticky left-0 bg-card px-4 py-2 text-left font-medium
                      whitespace-nowrap
                    "
                  >
                    <span className="num">{r.code}</span>
                    <span className="
                      ml-2 text-xs font-normal text-muted-foreground
                    "
                    >
                      {r.name}
                    </span>
                  </th>
                  <td className="px-4 py-2 text-right num whitespace-nowrap">{money(r.rate)}</td>
                  {r.nights.map(n => (
                    <td
                      key={n.night}
                      className={cn(`
                        px-3 py-2 text-center num whitespace-nowrap
                      `, n.held === 0 && `text-muted-foreground`)}
                    >
                      <span className="sr-only">{t('used_of_held_label', { used: count(n.picked), held: count(n.held) })}</span>
                      <span aria-hidden="true">
                        {count(n.picked)}
                        <span className="text-muted-foreground">{`/${count(n.held)}`}</span>
                      </span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
            {b.rooms.length > 1 && (
              <tfoot className="border-t text-xs text-muted-foreground">
                <tr>
                  <th
                    scope="row"
                    colSpan={2}
                    className="
                      sticky left-0 bg-card px-4 py-2 text-left font-medium
                    "
                  >
                    {t('total_rooms')}
                  </th>
                  {nightTotals.map((n, i) => (
                    <td key={b.dates[i]} className="px-3 py-2 text-center num">
                      <span className="sr-only">{t('used_of_held_label', { used: count(n.picked), held: count(n.held) })}</span>
                      <span aria-hidden="true">{`${count(n.picked)}/${count(n.held)}`}</span>
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        <p className="text-xs text-muted-foreground">{isOpen ? t('rooms_footnote_open') : t('rooms_footnote_released')}</p>
      </section>

      <section aria-labelledby="g-list" className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="g-list" className="text-sm font-medium">{t('rooming_list')}</h2>
          <p className="num text-xs text-muted-foreground">{t('rooming_count', { count: active })}</p>
        </div>
        {b.reservations.length === 0
          ? (
              <p className="
                rounded-md border bg-card px-4 py-6 text-center text-sm
                text-muted-foreground
              "
              >
                {isOpen && props.pickUp ? t('rooming_empty_hint') : t('rooming_empty')}
              </p>
            )
          : (
              <div className="overflow-x-auto rounded-md border bg-card">
                <table className="w-full text-sm">
                  <caption className="sr-only">{t('rooming_list')}</caption>
                  <thead className="
                    border-b bg-muted/40 text-xs text-muted-foreground
                  "
                  >
                    <tr>
                      <th
                        scope="col"
                        className="px-4 py-2 text-left font-medium"
                      >
                        {t('guest')}
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-2 text-left font-medium"
                      >
                        {t('confirmation')}
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-2 text-left font-medium"
                      >
                        {t('room_type')}
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-2 text-left font-medium"
                      >
                        {t('dates')}
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-2 text-left font-medium"
                      >
                        {t('status')}
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-2 text-right font-medium"
                      >
                        {t('total')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {b.reservations.map(r => (
                      <tr
                        key={r.id}
                        className={cn(`
                          border-b
                          last:border-0
                        `, r.status === 'cancelled' && `text-muted-foreground`)}
                      >
                        <th
                          scope="row"
                          className="
                            px-4 py-2 text-left font-medium whitespace-nowrap
                          "
                        >
                          {`${r.guest.firstName} ${r.guest.lastName ?? ''}`.trim()}
                        </th>
                        <td className="px-4 py-2">
                          <Link
                            href={`${base}/reservations/${r.id}`}
                            className="
                              num whitespace-nowrap underline-offset-4
                              hover:underline
                              focus-visible:outline-2
                              focus-visible:outline-offset-2
                              focus-visible:outline-ring
                            "
                          >
                            {r.confirmationNo}
                          </Link>
                        </td>
                        <td className="px-4 py-2 num">{r.roomTypeCode}</td>
                        <td className="px-4 py-2 num whitespace-nowrap">{stayDates(r.arrival, r.departure, locale)}</td>
                        <td className="px-4 py-2"><StatusBadge tone={STAY_TONE[r.status as keyof typeof STAY_TONE] ?? 'neutral'}>{statuses[r.status]}</StatusBadge></td>
                        <td className="
                          px-4 py-2 text-right num whitespace-nowrap
                        "
                        >
                          {money(r.total)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
      </section>

      <section aria-labelledby="g-deposits" className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="g-deposits" className="text-sm font-medium">{t('deposits')}</h2>
          {props.canOpenAccount && (
            <Link
              href={`${base}/house-accounts/${b.folioId}`}
              className="
                text-xs underline underline-offset-4
                focus-visible:outline-2 focus-visible:outline-offset-2
                focus-visible:outline-ring
              "
            >
              {t('open_account')}
            </Link>
          )}
        </div>
        {b.deposits.lines.length === 0
          ? (
              <p className="
                rounded-md border bg-card px-4 py-6 text-center text-sm
                text-muted-foreground
              "
              >
                {t('deposits_empty')}
              </p>
            )
          : (
              <div className="overflow-x-auto rounded-md border bg-card">
                <table className="w-full text-sm">
                  <caption className="sr-only">{t('deposits')}</caption>
                  <thead className="
                    border-b bg-muted/40 text-xs text-muted-foreground
                  "
                  >
                    <tr>
                      <th
                        scope="col"
                        className="px-4 py-2 text-left font-medium"
                      >
                        {t('due_date')}
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-2 text-left font-medium"
                      >
                        {t('deposit_label')}
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-2 text-right font-medium"
                      >
                        {t('amount')}
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-2 text-right font-medium"
                      >
                        {t('paid')}
                      </th>
                      <th
                        scope="col"
                        className="px-4 py-2 text-left font-medium"
                      >
                        {t('status')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {b.deposits.lines.map(d => (
                      <tr
                        key={d.id}
                        className="
                          border-b
                          last:border-0
                        "
                      >
                        <th
                          scope="row"
                          className="
                            px-4 py-2 text-left num font-normal
                            whitespace-nowrap
                          "
                        >
                          {formatAd(d.dueDate, locale)}
                        </th>
                        <td className="px-4 py-2">
                          {d.label ?? (
                            <span className="text-muted-foreground">
                              {t('deposit_unlabelled')}
                            </span>
                          )}
                        </td>
                        <td className="
                          px-4 py-2 text-right num whitespace-nowrap
                        "
                        >
                          {money(d.amount)}
                        </td>
                        <td className="
                          px-4 py-2 text-right num whitespace-nowrap
                        "
                        >
                          {money(d.paid)}
                        </td>
                        <td className="px-4 py-2 whitespace-nowrap">
                          <StatusBadge tone={DEPOSIT_TONE[d.state]}>{deposits[d.state]}</StatusBadge>
                          {d.reminded && d.state !== 'paid' && (
                            <span className="ml-2 text-xs text-muted-foreground">
                              {t('reminded')}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t text-sm">
                    <tr>
                      <th
                        scope="row"
                        colSpan={2}
                        className="px-4 py-2 text-left font-medium"
                      >
                        {t('outstanding')}
                      </th>
                      <td className="
                        px-4 py-2 text-right num text-muted-foreground
                      "
                      >
                        {money(b.deposits.scheduled)}
                      </td>
                      <td className="
                        px-4 py-2 text-right num text-muted-foreground
                      "
                      >
                        {money(b.deposits.paid)}
                      </td>
                      <td className="px-4 py-2 whitespace-nowrap">
                        <span className="num font-medium">{money(b.deposits.outstanding)}</span>
                        {toMinor(b.deposits.overdue, b.currency) > 0n && (
                          <StatusBadge tone="danger" className="ml-2">
                            <span className="num">
                              {t('overdue_amount', { amount: money(b.deposits.overdue) })}
                            </span>
                          </StatusBadge>
                        )}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
        <p className="text-xs text-muted-foreground">{b.contactEmail ? t('deposits_footnote_email') : t('deposits_footnote_no_email')}</p>
      </section>

      <Sheet open={panel !== null} onOpenChange={next => !next && setPanel(null)}>
        <SheetContent className={cn('w-full gap-0 overflow-y-auto', panel === 'edit'
          ? `sm:max-w-2xl`
          : `sm:max-w-md`)}
        >
          {panel === 'edit' && props.manage && (
            <GroupBlockForm
              property={props.property}
              choices={props.choices}
              businessDate={b.businessDate}
              horizonEnd={props.horizonEnd}
              currency={b.currency}
              block={b}
              submit={props.manage.update}
              submissionKey={key}
              onDone={() => done(t('saved'))}
            />
          )}
          {panel === 'deposits' && props.manage && <DepositsForm {...props} submissionKey={key} onDone={() => done(t('deposits_saved'))} />}
          {panel === 'release' && props.manage && <ReleaseForm {...props} submissionKey={key} onDone={() => done(t('released_notice', { count: unused }))} />}
          {panel === 'pick_up' && props.pickUp && (
            <PickUpForm
              {...props}
              submit={props.pickUp}
              submissionKey={key}
              onDone={(confirmationNo) => {
                setKey(crypto.randomUUID());
                done(t('picked_up', { confirmationNo }));
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

type ViewProps = Parameters<typeof GroupBlockView>[0] & { submissionKey: string };

function DepositsForm(props: ViewProps & { onDone: () => void }) {
  const t = useTranslations('Groups');
  const b = props.block;
  const [rows, setRows] = useState(() => (b.deposits.lines.length > 0
    ? b.deposits.lines.map(d => ({ key: d.id, dueDate: d.dueDate, amount: d.amount, label: d.label ?? '' }))
    : [{ key: crypto.randomUUID(), dueDate: b.releaseDate, amount: '', label: '' }]));
  const form = useActionForm(
    SaveGroupDepositsInput,
    input => props.manage!.saveDeposits({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(),
    {
      explain: field => (/\.dueDate$/.test(field) ? t('error_deposit_date') : /\.amount$/.test(field) ? t('error_deposit_amount') : undefined),
      summary: errors => (errors.version ? t('error_version') : undefined),
    },
  );
  const err = form.fieldErrors;
  const setRow = (key: string, change: Partial<(typeof rows)[number]>) => setRows(all => all.map(r => (r.key === key ? { ...r, ...change } : r)));

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ blockId: b.id, version: b.version, deposits: rows.map(({ key: _, ...r }) => r) });
      }}
    >
      <SheetHeader className="px-5 pt-5 pb-4">
        <SheetTitle>{t('edit_deposits')}</SheetTitle>
        <SheetDescription>{t('deposits_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-3 px-5 pb-5">
        {rows.length === 0 && <p className="text-sm text-muted-foreground">{t('deposits_none_left')}</p>}
        {rows.map((r, i) => (
          <fieldset
            key={r.key}
            className="
              grid grid-cols-[1fr_1fr_auto] items-end gap-2 border-b pb-3
              last:border-0
            "
          >
            <legend className="sr-only">{t('deposit_n', { n: i + 1 })}</legend>
            <Field id={`d-date-${r.key}`} label={t('due_date')} error={err[`deposits.${i}.dueDate`]}>
              <Input id={`d-date-${r.key}`} type="date" className="num" value={r.dueDate} onChange={event => setRow(r.key, { dueDate: event.target.value })} {...describedBy(`d-date-${r.key}`, err[`deposits.${i}.dueDate`])} />
            </Field>
            <Field id={`d-amount-${r.key}`} label={t('amount_in', { currency: b.currency })} error={err[`deposits.${i}.amount`]}>
              <Input
                id={`d-amount-${r.key}`}
                inputMode="decimal"
                className="text-right num"
                value={r.amount}
                onChange={event => setRow(r.key, { amount: event.target.value })}
                {...describedBy(`d-amount-${r.key}`, err[`deposits.${i}.amount`])}
              />
            </Field>
            <Button type="button" size="sm" variant="ghost" onClick={() => setRows(all => all.filter(x => x.key !== r.key))}>
              {t('remove')}
              <span className="sr-only">{` ${t('deposit_n', { n: i + 1 })}`}</span>
            </Button>
            <Field
              id={`d-label-${r.key}`}
              label={t('deposit_label')}
              className="col-span-3 space-y-1.5"
            >
              <Input id={`d-label-${r.key}`} value={r.label} maxLength={80} placeholder={t('deposit_label_placeholder')} onChange={event => setRow(r.key, { label: event.target.value })} />
            </Field>
          </fieldset>
        ))}
        {rows.length < MAX_GROUP_DEPOSITS && (
          <Button type="button" size="sm" variant="outline" onClick={() => setRows(all => [...all, { key: crypto.randomUUID(), dueDate: b.releaseDate, amount: '', label: '' }])}>
            {t('add_deposit')}
          </Button>
        )}
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{form.pending ? t('saving') : t('save')}</Button>
      </SheetFooter>
    </form>
  );
}

function ReleaseForm(props: ViewProps & { onDone: () => void }) {
  const t = useTranslations('Groups');
  const b = props.block;
  const free = b.roomNightsHeld - b.roomNightsPicked;
  const form = useActionForm(
    ReleaseGroupBlockInput,
    input => props.manage!.release({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(),
    { summary: errors => (errors.version ? t('error_version') : errors.status ? t('error_released') : undefined) },
  );

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ id: b.id, version: b.version });
      }}
    >
      <SheetHeader className="px-5 pt-5 pb-4">
        <SheetTitle>{t('release_title')}</SheetTitle>
        <SheetDescription>{t('release_description', { date: formatAd(b.releaseDate, useLocale() === 'ne' ? 'ne' : 'en') })}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-3 px-5 pb-5 text-sm">
        <p className="num">{t('release_count', { count: free })}</p>
        <p className="text-muted-foreground">{t('release_after')}</p>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{form.pending ? t('saving') : t('release_submit')}</Button>
      </SheetFooter>
    </form>
  );
}

function PickUpForm(props: ViewProps & { submit: PropertyAction; onDone: (confirmationNo: string) => void }) {
  const t = useTranslations('Groups');
  const tb = useTranslations('Booking');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const b = props.block;
  const [guest, setGuest] = useState<{ id: string; name: string } | null>(null);
  const [values, setValues] = useState(() => ({
    roomTypeId: b.rooms.find(r => r.nights.some(n => n.picked < n.held))?.roomTypeId ?? b.rooms[0]?.roomTypeId ?? '',
    arrival: b.arrival > b.businessDate ? b.arrival : b.businessDate,
    departure: b.departure,
    adults: '2',
    children: '0',
    source: 'email' as (typeof MANUAL_SOURCES)[number],
    guarantee: 'deposit' as (typeof GUARANTEES)[number],
    specialRequests: '',
  }));
  const room = b.rooms.find(r => r.roomTypeId === values.roomTypeId);
  // What the chosen stay leaves free in the block, night by night
  const fullNights = room?.nights.filter(n => n.night >= values.arrival && n.night < values.departure && n.picked >= n.held).map(n => n.night) ?? [];
  const form = useActionForm(
    PickUpInput,
    input => props.submit({ ...props.property, input, idempotencyKey: props.submissionKey }),
    result => props.onDone((result.data as { confirmationNo: string }).confirmationNo),
    {
      detailKeys: ['nights', 'date', 'reasons'],
      explain: (field, reason) => (field === 'arrival'
        ? reason === 'outside_block' ? t('error_outside_block') : t('error_arrival_past')
        : field === 'departure' ? t('error_pick_departure') : field === 'guestId' ? t('error_guest') : undefined),
      summary: errors => (errors.groupBlockId?.[0] === 'full'
        ? t('error_full', { nights: (errors.nights ?? []).map(n => formatAd(n, locale)).join(', ') })
        : errors.reasons?.[0] === 'occupancy'
          ? t('error_occupancy')
          : errors.status ? t('error_released') : undefined),
    },
  );
  const err = form.fieldErrors;
  const set = (field: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setValues(v => ({ ...v, [field]: event.target.value }));

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ ...values, blockId: b.id, guestId: guest?.id ?? '', adults: Number.parseInt(values.adults, 10), children: Number.parseInt(values.children, 10) });
      }}
    >
      <SheetHeader className="px-5 pt-5 pb-4">
        <SheetTitle>{t('pick_up')}</SheetTitle>
        <SheetDescription>{t('pick_up_description', { group: b.name })}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 pb-5">
        <div className="space-y-1.5">
          <p className="text-sm font-medium">{t('guest')}</p>
          {guest
            ? (
                <div className="
                  flex items-center justify-between gap-3 rounded-md border
                  bg-card px-3 py-2 text-sm
                "
                >
                  <span className="font-medium">{guest.name}</span>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setGuest(null)}>{tb('change_guest')}</Button>
                </div>
              )
            : props.guestPicker(setGuest)}
          {err.guestId && <p className="text-xs text-destructive">{err.guestId}</p>}
        </div>
        <Field id="p-type" label={t('room_type')} error={err.roomTypeId}>
          <select id="p-type" className={cn(selectClass, 'num')} value={values.roomTypeId} onChange={set('roomTypeId')}>
            {b.rooms.map(r => <option key={r.roomTypeId} value={r.roomTypeId}>{`${r.code} · ${r.name} · ${formatMoney(toMinor(r.rate, b.currency), b.currency, locale)}`}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field id="p-arrival" label={t('arrival')} error={err.arrival}>
            <Input id="p-arrival" type="date" className="num" min={b.arrival} max={b.departure} value={values.arrival} onChange={set('arrival')} {...describedBy('p-arrival', err.arrival)} />
          </Field>
          <Field id="p-departure" label={t('departure')} error={err.departure}>
            <Input id="p-departure" type="date" className="num" min={values.arrival} max={b.departure} value={values.departure} onChange={set('departure')} {...describedBy('p-departure', err.departure)} />
          </Field>
        </div>
        {fullNights.length > 0 && (
          <p className="text-xs text-signal-warn">{t('pick_full_hint', { nights: fullNights.map(n => formatAd(n, locale)).join(', ') })}</p>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field id="p-adults" label={t('adults')}>
            <Input id="p-adults" type="number" min={1} max={20} className="num" value={values.adults} onChange={set('adults')} />
          </Field>
          <Field id="p-children" label={t('children')}>
            <Input
              id="p-children"
              type="number"
              min={0}
              max={20}
              className="num"
              value={values.children}
              onChange={set('children')}
            />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field id="p-source" label={tb('field_source')}>
            <select id="p-source" className={selectClass} value={values.source} onChange={set('source')}>
              {MANUAL_SOURCES.map(s => <option key={s} value={s}>{tb(`source_${s}`)}</option>)}
            </select>
          </Field>
          <Field id="p-guarantee" label={tb('field_guarantee')}>
            <select id="p-guarantee" className={selectClass} value={values.guarantee} onChange={set('guarantee')}>
              {GUARANTEES.map(g => <option key={g} value={g}>{tb(`guarantee_${g}`)}</option>)}
            </select>
          </Field>
        </div>
        <Field id="p-requests" label={tb('field_special_requests')}>
          <textarea id="p-requests" className={textareaClass} value={values.specialRequests} onChange={set('specialRequests')} />
        </Field>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending} disabled={!room}>{form.pending ? t('saving') : t('pick_up_submit')}</Button>
      </SheetFooter>
    </form>
  );
}
