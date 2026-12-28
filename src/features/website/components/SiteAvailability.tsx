import type { SiteLanguage } from '../content';
import type { SiteData, SiteRoom } from '../site';
import type { AvailabilityResult } from '@/features/rates';
import { useTranslations } from 'next-intl';
import { cn } from '@/utils/Helpers';
import { formatMoney } from '@/utils/money';
import { Photo, SiteFooter, SiteHeader, SiteRoot } from './templates/parts';
import { contactAction, hasPhoto, navSections, wrap } from './templates/siteHelpers';

// The website's dates-and-prices page (Unit 10.2), in the published template's world. A plain GET form, so it
// works without JavaScript; the prices come from the staff search restricted to plans sold online. Booking on
// the site (Unit 10.3) leads to checkout when the hotel takes online bookings; otherwise to its phone or email.

export type SiteSearchValues = { arrival: string; departure: string; adults: number; children: number };

export type SiteSearchOutcome
  = | { kind: 'none' }
    | { kind: 'invalid' }
    | { kind: 'rate_limited'; retryAfter: number }
    | { kind: 'result'; result: AvailabilityResult };

type Props = {
  data: SiteData;
  /** The site's home page, for the header's links. */
  homeHref: string;
  /** Where the form submits: this page. */
  formAction: string;
  /** Query parameters the form keeps (the preview's `view`). */
  hidden?: Record<string, string>;
  values: SiteSearchValues;
  /** The first night a guest can book: the hotel's business date. */
  minDate: string;
  outcome: SiteSearchOutcome;
  /** The checkout page, when the site takes bookings (Unit 10.3); null: each price leads to the phone or email. */
  bookHref?: string | null;
};

const MAX_ADULTS = 8;
const MAX_CHILDREN = 6;

function formatDate(date: string, language: SiteLanguage) {
  return new Intl.DateTimeFormat(language === 'ne' ? 'ne-NP' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${date}T00:00:00Z`));
}

const field = `
  min-h-11 w-full border border-(--site-line) bg-(--site-ground) px-3 text-base text-(--site-ink)
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--site-focus)
`;

function SearchForm(props: Props) {
  const t = useTranslations('Website');
  return (
    <form
      method="get"
      action={props.formAction}
      className="
        grid grid-cols-2 gap-4
        md:grid-cols-[1fr_1fr_8rem_8rem_auto] md:items-end
      "
    >
      {Object.entries(props.hidden ?? {}).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <label className="flex flex-col gap-1.5 text-sm text-(--site-muted)">
        {t('search_arrival')}
        <input
          type="date"
          name="arrival"
          required
          min={props.minDate}
          defaultValue={props.values.arrival}
          className={cn(field, `num`)}
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm text-(--site-muted)">
        {t('search_departure')}
        <input
          type="date"
          name="departure"
          required
          min={props.minDate}
          defaultValue={props.values.departure}
          className={cn(field, `num`)}
        />
      </label>
      <label className="flex flex-col gap-1.5 text-sm text-(--site-muted)">
        {t('search_adults')}
        <select
          name="adults"
          defaultValue={String(props.values.adults)}
          className={cn(field, `num`)}
        >
          {Array.from({ length: MAX_ADULTS }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1.5 text-sm text-(--site-muted)">
        {t('search_children')}
        <select
          name="children"
          defaultValue={String(props.values.children)}
          className={cn(field, `num`)}
        >
          {Array.from({ length: MAX_CHILDREN + 1 }, (_, i) => i).map(n => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <button
        type="submit"
        className="
          col-span-2 inline-flex min-h-11 items-center justify-center
          bg-(--site-accent) px-6 text-base text-(--site-on-accent)
          transition-transform duration-150 ease-out
          focus-visible:outline-2 focus-visible:outline-offset-2
          focus-visible:outline-(--site-focus)
          active:scale-[0.98]
          md:col-span-1
        "
      >
        {t('search_submit')}
      </button>
    </form>
  );
}

type ResultType = Extract<AvailabilityResult, { ok: true }>['types'][number];
type Problem = Extract<ResultType['plans'][number]['quote'], { ok: false }>['problems'][number];

/** Why a room can't be had for these dates, in the guest's words: the first problem of the first plan. */
function problemText(problem: Problem, t: ReturnType<typeof useTranslations<'Website'>>, language: SiteLanguage) {
  switch (problem.reason) {
    case 'min_los':
      return t('problem_min_los', { count: problem.value });
    case 'max_los':
      return t('problem_max_los', { count: problem.value });
    case 'cta':
      return t('problem_cta', { date: formatDate(problem.night, language) });
    case 'ctd':
      return t('problem_ctd', { date: formatDate(problem.night, language) });
    case 'occupancy':
      return t('problem_occupancy', { count: problem.value });
    default:
      return t('problem_unavailable');
  }
}

function RoomResult(props: { data: SiteData; room: SiteRoom; type: ResultType; currency: string; nights: number; values: SiteSearchValues; bookHref: string | null }) {
  const t = useTranslations('Website');
  const { language } = props.data;
  const sellable = props.type.remaining > 0 ? props.type.plans.filter(plan => plan.quote.ok) : [];
  const contact = contactAction(props.data, t);
  const { email } = props.data.content.contact;
  const ask = (plan: string) => email
    ? `mailto:${email}?subject=${encodeURIComponent(`${props.room.name} · ${plan} · ${props.values.arrival} – ${props.values.departure}`)}`
    : contact.href;
  const book = (planId: string) => `${props.bookHref}?${new URLSearchParams({
    room: props.room.id,
    plan: planId,
    arrival: props.values.arrival,
    departure: props.values.departure,
    adults: String(props.values.adults),
    children: String(props.values.children),
  })}`;
  const firstProblem = props.type.plans.flatMap(plan => (plan.quote.ok ? [] : plan.quote.problems))[0];
  const photo = hasPhoto(props.data, props.room.image);

  return (
    <article className={cn('grid gap-6 border-t border-(--site-line) py-8', photo && `
      md:grid-cols-12 md:gap-10
    `)}
    >
      {photo && (
        <div className="
          aspect-4/3 overflow-hidden bg-(--site-alt)
          md:col-span-4
        "
        >
          <Photo data={props.data} image={props.room.image} sizes="(min-width: 768px) 33vw, 100vw" />
        </div>
      )}
      <div className={cn('flex flex-col gap-4', photo && 'md:col-span-8')}>
        <div className="flex flex-col gap-1">
          <h2 className="site-display text-2xl/tight text-(--site-ink)">{props.room.name}</h2>
          <p className="text-base/6 text-(--site-muted)">{t('sleeps', { count: props.room.maxOccupancy })}</p>
        </div>
        {sellable.length > 0
          ? (
              <ul className="border-t border-(--site-line)">
                {sellable.map(plan => plan.quote.ok && (
                  <li
                    key={plan.id}
                    className="
                      flex flex-col gap-3 border-b border-(--site-line) py-4
                      last:border-b-0 last:pb-0
                      sm:flex-row sm:items-center sm:justify-between
                    "
                  >
                    <div className="flex flex-col gap-0.5">
                      <span className="text-base/6 text-(--site-ink)">{plan.name}</span>
                      <span className="text-sm/5 text-(--site-muted)">{t(`meal_${plan.mealPlan}`)}</span>
                    </div>
                    <div className="
                      flex flex-wrap items-center gap-x-6 gap-y-2
                      sm:justify-end
                    "
                    >
                      <p className="
                        flex flex-col
                        sm:items-end
                      "
                      >
                        <span className="num text-xl/7 text-(--site-ink)">{formatMoney(plan.quote.totalMinor, props.currency, language)}</span>
                        <span className="text-sm/5 text-(--site-muted)">{t('price_for', { count: props.nights })}</span>
                      </p>
                      <a
                        href={props.bookHref ? book(plan.id) : ask(plan.name)}
                        className="
                          inline-flex min-h-11 items-center border
                          border-(--site-ink) px-5 text-base text-(--site-ink)
                          transition-[background-color,color,transform]
                          duration-150 ease-out
                          hover:bg-(--site-ink) hover:text-(--site-ground)
                          focus-visible:outline-2 focus-visible:outline-offset-2
                          focus-visible:outline-(--site-focus)
                          active:scale-[0.98]
                        "
                      >
                        {props.bookHref ? t('action_book') : email ? t('action_email') : contact.label}
                      </a>
                    </div>
                  </li>
                ))}
              </ul>
            )
          : (
              <p className="text-base/7 text-(--site-muted)">
                {props.type.remaining === 0
                  ? t('sold_out')
                  : firstProblem ? problemText(firstProblem, t, language) : t('no_online_prices')}
              </p>
            )}
      </div>
    </article>
  );
}

export function SiteAvailability(props: Props) {
  const t = useTranslations('Website');
  const { data, outcome } = props;
  const result = outcome.kind === 'result' ? outcome.result : null;
  const byId = new Map(result?.ok ? result.types.map(type => [type.id, type]) : []);
  // The site's room order, with the rooms on sale for the stay first
  const onSale = (id: string) => byId.get(id)!.remaining > 0 && byId.get(id)!.plans.some(plan => plan.quote.ok);
  const shown = result?.ok
    ? data.rooms.filter(room => byId.has(room.id)).sort((a, b) => Number(onSale(b.id)) - Number(onSale(a.id)))
    : [];
  const contact = contactAction(data, t);

  return (
    <SiteRoot data={data}>
      <SiteHeader data={data} sections={navSections(data, t)} homeHref={props.homeHref} action={false} />
      <main
        id="main"
        className={cn(wrap, `
          flex flex-col gap-10 py-12
          md:py-16
        `)}
      >
        <div className="flex flex-col gap-6">
          <h1 className="
            site-display text-[clamp(2.25rem,5vw,3.5rem)]/[1.05]
            tracking-[-0.01em] text-(--site-ink)
          "
          >
            {t('search_title')}
          </h1>
          <SearchForm {...props} />
        </div>

        <div aria-live="polite" className="flex flex-col">
          {outcome.kind === 'invalid' && (
            <p className="text-base/7 text-(--site-ink)">
              {t('search_invalid')}
            </p>
          )}
          {outcome.kind === 'rate_limited' && (
            <p className="text-base/7 text-(--site-ink)">
              {t('search_rate_limited', { seconds: outcome.retryAfter })}
            </p>
          )}
          {result && !result.ok && (
            <p className="text-base/7 text-(--site-ink)">
              {result.reason === 'past'
                ? t('search_past', { date: formatDate(result.date, data.language) })
                : t('search_beyond', { date: formatDate(result.date, data.language) })}
            </p>
          )}
          {result?.ok && (
            <>
              <p className="pb-2 text-base/7 text-(--site-muted) tabular-nums">
                {t('search_summary', {
                  arrival: formatDate(props.values.arrival, data.language),
                  departure: formatDate(props.values.departure, data.language),
                  nights: result.nights,
                  guests: props.values.adults + props.values.children,
                })}
              </p>
              {shown.length === 0 && (
                <p className="text-base/7 text-(--site-ink)">
                  {t('search_empty')}
                </p>
              )}
              {shown.map(room => (
                <RoomResult key={room.id} data={data} room={room} type={byId.get(room.id)!} currency={result.currency} nights={result.nights} values={props.values} bookHref={props.bookHref ?? null} />
              ))}
              {contact.href !== '#rooms' && (
                <p className="
                  border-t border-(--site-line) pt-6 text-base/7
                  text-(--site-muted)
                "
                >
                  {t('search_contact')}
                  {' '}
                  <a
                    href={contact.href}
                    className="text-(--site-ink) underline underline-offset-4"
                  >
                    {contact.label}
                  </a>
                </p>
              )}
            </>
          )}
        </div>
      </main>
      <SiteFooter data={data} />
    </SiteRoot>
  );
}
