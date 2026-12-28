import type { PlanView } from '@/features/platform/billingModel';
import { ArrowRight, Check } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { StatusBadge } from '@/components/StatusBadge';
import { buttonVariants } from '@/components/ui/buttonVariants';
import { Link } from '@/libs/I18nNavigation';
import { AppConfig } from '@/utils/AppConfig';
import { formatMoney } from '@/utils/money';
import { toDevanagariDigits } from '@/utils/nepali-date';
import { sectionHeading } from './landing';
import { Wrap } from './Wrap';

/**
 * The plans as the `plan` table holds them (FR-19.1, Unit 7.5): price a month and the limits, in the
 * Features section's ruled sheet. Every module is in every plan; only the counts differ. Without the
 * catalogue (no database at build) it points to support instead of showing made-up prices.
 */
export const Pricing = (props: { plans: PlanView[]; trial: { days: number; planCode: string } }) => {
  const t = useTranslations('Pricing');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const figure = (n: number) => (locale === 'ne' ? toDevanagariDigits(n.toLocaleString('en-US')) : n.toLocaleString('en-US'));
  // Whole rupees: a monthly price never has paisa
  const price = (p: PlanView) => formatMoney(BigInt(p.priceMinor), p.currency, locale).replace(/\.[0०]{2}$/, '');

  return (
    <section id="pricing" className="scroll-mt-14 border-b">
      <Wrap className="
        py-20
        sm:py-28
      "
      >
        <div className="max-w-2xl">
          <h2 className={sectionHeading}>{t('title')}</h2>
          <p className="mt-4 text-lg text-pretty text-muted-foreground">{t('description')}</p>
        </div>

        {props.plans.length > 0
          ? (
              <ul className="
                mt-12 grid gap-px overflow-hidden rounded-xl border bg-border
                md:grid-cols-3
              "
              >
                {props.plans.map(p => (
                  <li
                    key={p.code}
                    className="
                      flex flex-col bg-card p-6
                      sm:p-7
                    "
                  >
                    <div className="
                      flex min-h-6 items-center justify-between gap-3
                    "
                    >
                      <h3 className="font-medium">{p.name}</h3>
                      {p.code === props.trial.planCode && <StatusBadge tone="neutral">{t('trial_badge')}</StatusBadge>}
                    </div>
                    <p className="mt-6">
                      <span className="
                        num text-3xl font-semibold tracking-tight
                      "
                      >
                        {price(p)}
                      </span>
                      <span className="ml-1.5 text-sm text-muted-foreground">{t('per_month')}</span>
                    </p>
                    <ul className="mt-6 space-y-2 border-t pt-5 text-sm">
                      {[
                        p.maxProperties === null ? t('properties_any') : t('properties', { count: p.maxProperties, n: figure(p.maxProperties) }),
                        p.maxRooms === null ? t('rooms_any') : t('rooms', { n: figure(p.maxRooms) }),
                        t('every_module'),
                      ].map(line => (
                        <li key={line} className="flex gap-2">
                          <Check
                            aria-hidden="true"
                            className="
                              mt-0.5 size-4 shrink-0 text-muted-foreground
                            "
                          />
                          {line}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            )
          : (
              <p className="
                mt-12 max-w-2xl rounded-xl border bg-card p-6 text-pretty
              "
              >
                {t('no_catalogue')}
                {' '}
                <a
                  href={`mailto:${AppConfig.email.support}`}
                  className="
                    font-medium underline underline-offset-4
                    focus-visible:ring-2 focus-visible:ring-ring
                    focus-visible:outline-none
                  "
                >
                  {AppConfig.email.support}
                </a>
              </p>
            )}

        <div className="
          mt-10 flex flex-col gap-4
          sm:flex-row sm:items-center sm:justify-between
        "
        >
          <div className="
            max-w-xl space-y-1 text-sm text-pretty text-muted-foreground
          "
          >
            <p>{t('trial_note', { days: figure(props.trial.days) })}</p>
            {props.plans.length > 0 && (
              <p>
                {t('other_currency')}
                {' '}
                <a
                  href={`mailto:${AppConfig.email.support}`}
                  className="
                    rounded-sm text-foreground underline underline-offset-4
                    outline-none
                    hover:decoration-2
                    focus-visible:ring-2 focus-visible:ring-ring
                  "
                >
                  {AppConfig.email.support}
                </a>
              </p>
            )}
          </div>
          <Link
            href="/sign-up"
            className={buttonVariants({ size: 'lg', className: `
              shrink-0
              max-sm:w-full
            ` })}
          >
            {t('trial_button', { days: figure(props.trial.days) })}
            <ArrowRight aria-hidden="true" />
          </Link>
        </div>
      </Wrap>
    </section>
  );
};
