import { useTranslations } from 'next-intl';
import { formatMoney } from '@/utils/money';

// The stay at a glance (Unit 10.3), beside the checkout form and on the booking's page: dates, guests, room
// and rate, the price as it is made up, and what cancelling costs. A server component: plain HTML.

export type SummaryStay = {
  language: 'en' | 'ne';
  roomName: string;
  planName: string;
  mealPlan: 'EP' | 'CP' | 'MAP' | 'AP';
  arrival: string;
  departure: string;
  nights: number;
  adults: number;
  children: number;
  currency: string;
  /** The price's parts before the total (the room, each tax); none on the booking page. */
  lines: { label: string; amountMinor: string }[];
  totalMinor: string;
  taxInclusive: boolean;
  /** What cancelling costs, in a sentence. */
  policy: string;
};

const formatDate = (date: string, language: 'en' | 'ne') => new Intl.DateTimeFormat(language === 'ne' ? 'ne-NP' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  .format(new Date(`${date}T00:00:00Z`));

export function StaySummary(props: { stay: SummaryStay; title: string }) {
  const t = useTranslations('SiteBooking');
  const s = props.stay;
  const money = (minor: string) => formatMoney(BigInt(minor), s.currency, s.language);
  const row = (label: string, value: React.ReactNode, numeric = false) => (
    <div className="
      flex items-baseline justify-between gap-6 border-b border-(--site-line)
      py-3
    "
    >
      <dt className="text-sm/5 text-(--site-muted)">{label}</dt>
      <dd className={numeric
        ? `text-right text-base/6 text-(--site-ink) tabular-nums`
        : `text-right text-base/6 text-(--site-ink)`}
      >
        {value}
      </dd>
    </div>
  );
  return (
    <section
      aria-labelledby="summary-title"
      className="
        flex flex-col gap-4 border border-(--site-line) p-5
        md:p-6
      "
    >
      <div className="flex flex-col gap-1">
        <h2
          id="summary-title"
          className="site-display text-2xl/tight text-(--site-ink)"
        >
          {props.title}
        </h2>
        <p className="text-base/6 text-(--site-ink)">{s.roomName}</p>
        <p className="text-sm/5 text-(--site-muted)">{`${s.planName} · ${t(`meal_${s.mealPlan}`)}`}</p>
      </div>
      <dl className="border-t border-(--site-line)">
        {row(t('summary_arrival'), formatDate(s.arrival, s.language), true)}
        {row(t('summary_departure'), formatDate(s.departure, s.language), true)}
        {row(t('summary_nights'), new Intl.NumberFormat(s.language === 'ne' ? 'ne-NP' : 'en-GB').format(s.nights), true)}
        {row(t('summary_guests'), t('guests', { adults: s.adults, children: s.children }), true)}
        {s.lines.map(line => row(line.label, money(line.amountMinor), true))}
        <div className="flex items-baseline justify-between gap-6 pt-4">
          <dt className="text-base/6 font-medium text-(--site-ink)">{t('summary_total')}</dt>
          <dd className="text-right">
            <span className="block text-2xl/8 text-(--site-ink) tabular-nums">{money(s.totalMinor)}</span>
            <span className="block text-sm/5 text-(--site-muted)">{s.taxInclusive ? t('taxes_included') : t('taxes_added')}</span>
          </dd>
        </div>
      </dl>
      <p className="
        border-t border-(--site-line) pt-4 text-sm/6 text-(--site-muted)
      "
      >
        {s.policy}
      </p>
    </section>
  );
}
