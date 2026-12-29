'use client';

import type { PortalSearch } from '../model';
import type { PortalOffer, PortalOverview } from '../queries';
import type { ActionResult } from '@/server/action';
import type { PartnerCall } from '@/server/partner-action';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass, textareaClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { usePathname, useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { bpsToPercent, formatMoney, toMinor } from '@/utils/money';
import { formatAd, formatCount } from '@/utils/nepali-date';
import { PortalBookInput } from '../model';
import { PortalBookings, PortalStatement } from './PortalAccount';

type PartnerAction = (call: PartnerCall) => Promise<ActionResult<unknown>>;
type SearchResult
  = | { ok: true; nights: number; currency: string; offers: PortalOffer[] }
    | { ok: false; reason: 'past' | 'beyond_horizon'; date: string };
type Choice = { offer: PortalOffer; plan: PortalOffer['plans'][number] };

const th = 'px-4 py-2 font-medium';
const ADULTS = [1, 2, 3, 4, 5, 6, 7, 8];
const CHILDREN = [0, 1, 2, 3, 4, 5, 6];

/**
 * A company account's partner portal (Unit 12.2): search the account's own rates for a stay, book one for a
 * guest in a side sheet (confirmed at once, billed to the account), then its bookings and what it owes.
 */
export function PortalWorkspace(props: {
  memberId: string;
  overview: PortalOverview;
  search: PortalSearch;
  searchInvalid: boolean;
  results: SearchResult;
  actions: { book: PartnerAction; cancel: PartnerAction };
}) {
  const t = useTranslations('Portal');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const pathname = usePathname();
  const { overview } = props;
  const [query, setQuery] = useState(() => ({ ...props.search, adults: String(props.search.adults), children: String(props.search.children) }));
  const [choice, setChoice] = useState<Choice | null>(null);
  const [key, setKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const money = (minor: string) => formatMoney(BigInt(minor), overview.currency, locale);
  const { account } = overview;

  return (
    <div className="space-y-8">
      <header className="
        flex flex-wrap items-end justify-between gap-x-6 gap-y-3
      "
      >
        <div className="space-y-1">
          <h1 className="text-xl font-semibold text-balance">{overview.hotel}</h1>
          <p className="text-sm text-muted-foreground">
            {account.kind === 'agency' && account.commissionBps > 0
              ? t('account_line_agency', { account: account.name, percent: bpsToPercent(account.commissionBps) })
              : t('account_line', { account: account.name })}
          </p>
        </div>
        <dl className="
          grid grid-cols-[max-content_max-content] gap-x-4 gap-y-1 text-sm
        "
        >
          <dt className="text-muted-foreground">{t('credit_available')}</dt>
          <dd className="text-right num">{account.availableMinor === null ? t('no_limit') : money(account.availableMinor)}</dd>
          <dt className="text-muted-foreground">{t('net_due')}</dt>
          <dd className="text-right num">{money(overview.totals.netMinor)}</dd>
        </dl>
      </header>

      {notice && (
        <p
          role="status"
          className="rounded-md border bg-card px-4 py-3 text-sm"
        >
          {notice}
        </p>
      )}

      <section aria-labelledby="portal-search" className="space-y-3">
        <h2 id="portal-search" className="text-base font-semibold">{t('search_title')}</h2>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            setNotice(null);
            router.push(`${pathname}?${new URLSearchParams(query).toString()}`);
          }}
        >
          <div className="space-y-1.5">
            <label htmlFor="ps-arrival" className="block text-sm font-medium">{t('arrival')}</label>
            <Input id="ps-arrival" type="date" className="w-40 num" value={query.arrival} min={overview.businessDate} onChange={event => setQuery(q => ({ ...q, arrival: event.target.value }))} required />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="ps-departure" className="block text-sm font-medium">{t('departure')}</label>
            <Input id="ps-departure" type="date" className="w-40 num" value={query.departure} min={query.arrival} onChange={event => setQuery(q => ({ ...q, departure: event.target.value }))} required />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="ps-adults" className="block text-sm font-medium">{t('adults')}</label>
            <select id="ps-adults" className={cn(selectClass, 'w-20 num')} value={query.adults} onChange={event => setQuery(q => ({ ...q, adults: event.target.value }))}>
              {ADULTS.map(n => <option key={n} value={n}>{formatCount(n, locale)}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="ps-children" className="block text-sm font-medium">{t('children')}</label>
            <select id="ps-children" className={cn(selectClass, 'w-20 num')} value={query.children} onChange={event => setQuery(q => ({ ...q, children: event.target.value }))}>
              {CHILDREN.map(n => <option key={n} value={n}>{formatCount(n, locale)}</option>)}
            </select>
          </div>
          <Button type="submit">{t('search')}</Button>
        </form>
        {props.searchInvalid && (
          <p
            role="alert"
            className="text-sm text-destructive"
          >
            {t('error_search')}
          </p>
        )}
        <Results
          results={props.results}
          search={props.search}
          money={money}
          onBook={(next) => {
            setKey(crypto.randomUUID());
            setNotice(null);
            setChoice(next);
          }}
        />
      </section>

      <PortalBookings
        memberId={props.memberId}
        bookings={overview.bookings}
        businessDate={overview.businessDate}
        currency={overview.currency}
        cancel={props.actions.cancel}
        onCancelled={(code) => {
          setNotice(t('cancelled', { code }));
          router.refresh();
        }}
      />

      <PortalStatement overview={overview} />

      <Sheet open={choice !== null} onOpenChange={next => !next && setChoice(null)}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {choice && (
            <BookForm
              memberId={props.memberId}
              choice={choice}
              search={props.search}
              currency={overview.currency}
              money={money}
              book={props.actions.book}
              submissionKey={key}
              onDone={(code) => {
                setChoice(null);
                setNotice(t('booked', { code }));
                router.refresh();
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function Results(props: { results: SearchResult; search: PortalSearch; money: (minor: string) => string; onBook: (choice: Choice) => void }) {
  const t = useTranslations('Portal');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { results } = props;
  if (!results.ok) {
    return (
      <p className="
        rounded-md border bg-card px-4 py-6 text-sm text-muted-foreground
      "
      >
        {results.reason === 'past' ? t('error_past', { date: formatAd(results.date, locale) }) : t('error_horizon', { date: formatAd(results.date, locale) })}
      </p>
    );
  }
  if (results.offers.length === 0) {
    return (
      <p className="
        rounded-md border bg-card px-4 py-6 text-sm text-muted-foreground
      "
      >
        {t('no_rates')}
      </p>
    );
  }
  const reason = (problems: string[]) => problems.map(p => t(`problem_${p as 'no_price'}`)).join(' · ');

  return (
    <div className="overflow-x-auto rounded-md border bg-card">
      <table className="w-full text-sm">
        <caption className="sr-only">{t('results_caption', { nights: results.nights })}</caption>
        <thead className="text-left text-xs text-muted-foreground">
          <tr className="border-b">
            <th scope="col" className={th}>{t('col_room')}</th>
            <th scope="col" className={th}>{t('col_rate')}</th>
            <th
              scope="col"
              className={cn(th, `
                hidden text-right
                sm:table-cell
              `)}
            >
              {t('col_total', { nights: formatCount(results.nights, locale), count: results.nights })}
            </th>
            <th scope="col" className={th}><span className="sr-only">{t('col_actions')}</span></th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {results.offers.flatMap(offer => offer.plans.map((plan, i) => {
            const soldOut = offer.remaining === 0;
            const bookable = !soldOut && plan.totalMinor !== null;
            return (
              <tr key={`${offer.roomTypeId}:${plan.id}`} className="align-top">
                {i === 0 && (
                  <th
                    scope="rowgroup"
                    rowSpan={offer.plans.length}
                    className="px-4 py-2 text-left font-medium"
                  >
                    {offer.roomType}
                    <span className={cn('block text-xs font-normal', soldOut
                      ? `text-destructive`
                      : `text-muted-foreground`)}
                    >
                      {soldOut ? t('sold_out') : t('rooms_left', { count: offer.remaining, n: formatCount(offer.remaining, locale) })}
                    </span>
                  </th>
                )}
                <td className="px-4 py-2">
                  <span className="num font-medium">{plan.code}</span>
                  {' '}
                  {plan.name}
                  <span className="block text-xs text-muted-foreground">{t(`meal_${plan.mealPlan as 'EP'}`)}</span>
                  {plan.totalMinor === null && (
                    <span className="block text-xs text-muted-foreground">
                      {reason(plan.problems)}
                    </span>
                  )}
                  {/* On a phone the total sits under the rate, so Book stays on screen */}
                  {plan.totalMinor !== null && (
                    <span className="
                      mt-1 block num font-medium
                      sm:hidden
                    "
                    >
                      {props.money(plan.totalMinor)}
                    </span>
                  )}
                </td>
                <td className="
                  hidden px-4 py-2 text-right num whitespace-nowrap
                  sm:table-cell
                "
                >
                  {plan.totalMinor === null ? '—' : props.money(plan.totalMinor)}
                </td>
                <td className="px-2 py-1 text-right">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!bookable}
                    onClick={() => props.onBook({ offer, plan })}
                    aria-label={t('book_label', { room: offer.roomType, rate: plan.name })}
                  >
                    {t('book')}
                  </Button>
                </td>
              </tr>
            );
          }))}
        </tbody>
      </table>
    </div>
  );
}

function BookForm(props: {
  memberId: string;
  choice: Choice;
  search: PortalSearch;
  currency: string;
  money: (minor: string) => string;
  book: PartnerAction;
  submissionKey: string;
  onDone: (code: string) => void;
}) {
  const t = useTranslations('Portal');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { offer, plan } = props.choice;
  const [values, setValues] = useState({ firstName: '', lastName: '', email: '', phone: '', reference: '', requests: '' });
  const set = (name: keyof typeof values) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setValues(v => ({ ...v, [name]: event.target.value }));
  const form = useActionForm(
    PortalBookInput,
    input => props.book({ memberId: props.memberId, input, idempotencyKey: props.submissionKey }),
    result => props.onDone((result.data as { confirmationNo: string }).confirmationNo),
    {
      explain: field => ({
        firstName: t('error_first_name'),
        lastName: t('error_last_name'),
        email: t('error_email'),
        phone: t('error_phone'),
        reference: t('error_reference'),
        requests: t('error_requests'),
      } as Record<string, string>)[field],
      summary: (fieldErrors) => {
        const reason = fieldErrors.companyAccountId?.[0] ?? fieldErrors.roomTypeId?.[0] ?? fieldErrors.ratePlanId?.[0];
        if (reason === 'over_credit_limit') {
          // The refusal carries what is still available, as a decimal in the property's currency
          const left = fieldErrors.companyAccountId?.[1];
          return t('error_credit', { amount: left ? props.money(toMinor(left, props.currency).toString()) : '' });
        }
        if (reason === 'inactive') {
          return t('error_inactive');
        }
        if (reason === 'sold_out') {
          return t('error_sold_out');
        }
        if (reason === 'unavailable' || reason === 'restricted') {
          return t('error_rate');
        }
        return undefined;
      },
    },
  );
  const err = form.fieldErrors;
  const field = (name: keyof typeof values, label: string, options: { required?: boolean; type?: string; autoComplete?: string; hint?: string; className?: string } = {}) => (
    <Field id={`pb-${name}`} label={label} error={err[name]} required={options.required} hint={options.hint}>
      <Input
        id={`pb-${name}`}
        type={options.type ?? 'text'}
        className={options.className}
        value={values[name]}
        onChange={set(name)}
        autoComplete={options.autoComplete ?? 'off'}
        aria-required={options.required ? 'true' : undefined}
        {...describedBy(`pb-${name}`, err[name], Boolean(options.hint))}
      />
    </Field>
  );

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ ...props.search, roomTypeId: offer.roomTypeId, ratePlanId: plan.id, ...values });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('book_title')}</SheetTitle>
        <SheetDescription>{t('book_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        <dl className="
          grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 rounded-md border
          bg-card px-4 py-3 text-sm
        "
        >
          <dt className="text-muted-foreground">{t('col_room')}</dt>
          <dd>{offer.roomType}</dd>
          <dt className="text-muted-foreground">{t('col_rate')}</dt>
          <dd>
            <span className="num">{plan.code}</span>
            {' '}
            {plan.name}
          </dd>
          <dt className="text-muted-foreground">{t('stay')}</dt>
          <dd className="num">{t('stay_dates', { from: formatAd(props.search.arrival, locale), to: formatAd(props.search.departure, locale) })}</dd>
          <dt className="text-muted-foreground">{t('guests')}</dt>
          <dd>{t('guest_count', { adults: props.search.adults, children: props.search.children, a: formatCount(props.search.adults, locale), c: formatCount(props.search.children, locale) })}</dd>
          <dt className="font-medium">{t('total')}</dt>
          <dd className="num font-medium">{plan.totalMinor && props.money(plan.totalMinor)}</dd>
        </dl>
        <div className="
          grid gap-4
          sm:grid-cols-2
        "
        >
          {field('firstName', t('first_name'), { required: true })}
          {field('lastName', t('last_name'), { required: true })}
        </div>
        {field('email', t('guest_email'), { type: 'email', hint: t('guest_email_hint') })}
        {field('phone', t('guest_phone'), { type: 'tel', className: 'num' })}
        {field('reference', t('reference'), { hint: t('reference_hint'), className: 'num' })}
        <Field id="pb-requests" label={t('requests')} error={err.requests}>
          <textarea id="pb-requests" rows={3} className={textareaClass} value={values.requests} onChange={set('requests')} {...describedBy('pb-requests', err.requests)} />
        </Field>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{form.pending ? t('booking') : t('confirm_booking')}</Button>
      </SheetFooter>
    </form>
  );
}
