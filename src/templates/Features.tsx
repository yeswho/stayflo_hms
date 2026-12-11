import { ArrowRight } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { StatusBadge } from '@/components/StatusBadge';
import { HK_TONE, TICKET_TONE } from '@/components/statusTones';
import { adToBs, formatBs, toDevanagariDigits } from '@/utils/nepali-date';
import { addDays, sectionHeading } from './landing';
import { Wrap } from './Wrap';

const MODULES = ['tape', 'frontdesk', 'housekeeping', 'folio', 'audit', 'kitchen'] as const;

const chip = 'num rounded-md border bg-background px-1.5 py-0.5 text-xs';

/**
 * The modules as one ruled sheet (the app's own tile pattern), each led by a fragment of its real screen
 * rather than an icon.
 */
export const Features = (props: { today: string }) => {
  const t = useTranslations('Features');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const digits = (text: string) => (locale === 'ne' ? toDevanagariDigits(text) : text);
  const arrow = (
    <ArrowRight
      aria-hidden="true"
      className="size-3.5 text-muted-foreground"
    />
  );

  const specimen: Record<(typeof MODULES)[number], React.ReactNode> = {
    tape: (
      <>
        <span className={chip}>{digits('101')}</span>
        {arrow}
        <span className={chip}>{digits('204')}</span>
      </>
    ),
    frontdesk: (
      <>
        <span className={chip}>{digits('204')}</span>
        <span className="
          rounded-md bg-primary px-2 py-0.5 text-xs font-medium
          text-primary-foreground
        "
        >
          {t('specimen_checkin')}
        </span>
      </>
    ),
    housekeeping: (
      <>
        <StatusBadge tone={HK_TONE.dirty}>{t('specimen_hk_dirty')}</StatusBadge>
        {arrow}
        <StatusBadge tone={HK_TONE.clean}>{t('specimen_hk_clean')}</StatusBadge>
        {arrow}
        <StatusBadge tone={HK_TONE.inspected}>{t('specimen_hk_inspected')}</StatusBadge>
      </>
    ),
    folio: (
      <span className="flex overflow-hidden rounded-md border text-xs">
        <span className="px-2 py-0.5 text-muted-foreground">{digits('1')}</span>
        <span className="border-l bg-background px-2 py-0.5 font-medium">{t('specimen_window')}</span>
      </span>
    ),
    audit: (
      <>
        <span className={chip}>{formatBs(adToBs(props.today), { locale })}</span>
        {arrow}
        <span className={chip}>{formatBs(adToBs(addDays(props.today, 1)), { locale })}</span>
      </>
    ),
    kitchen: (
      <>
        <span className={chip}>
          KOT
          {' '}
          {digits('014')}
        </span>
        <StatusBadge tone={TICKET_TONE.ready}>{t('specimen_ready')}</StatusBadge>
      </>
    ),
  };

  return (
    <section id="product" className="scroll-mt-14 border-b">
      <Wrap className="
        py-20
        sm:py-28
      "
      >
        <div className="max-w-2xl">
          <h2 className={sectionHeading}>{t('title')}</h2>
          <p className="mt-4 text-lg text-pretty text-muted-foreground">{t('description')}</p>
        </div>
        <ul className="
          mt-12 grid gap-px overflow-hidden rounded-xl border bg-border
          sm:grid-cols-2
          lg:grid-cols-3
        "
        >
          {MODULES.map(id => (
            <li
              key={id}
              className="
                flex flex-col bg-card p-6 transition-colors
                hover:bg-accent/40
                sm:p-7
              "
            >
              <div
                aria-hidden="true"
                className="flex h-7 flex-wrap items-center gap-1.5"
              >
                {specimen[id]}
              </div>
              <h3 className="mt-8 font-medium">{t(`${id}_title`)}</h3>
              <p className="mt-2 text-sm/6 text-pretty text-muted-foreground">{t(`${id}_description`)}</p>
            </li>
          ))}
        </ul>
      </Wrap>
    </section>
  );
};
