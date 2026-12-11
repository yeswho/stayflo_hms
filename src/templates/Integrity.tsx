import { useTranslations } from 'next-intl';
import { sectionHeading } from './landing';
import { Wrap } from './Wrap';

const RULES = ['overbooking', 'rooms', 'ledger', 'tenancy'] as const;

/** The page's one inverted band: what PostgreSQL guarantees whatever the app does (PRODUCT.md positioning). */
export const Integrity = () => {
  const t = useTranslations('Integrity');

  return (
    <section className="border-b bg-band text-band-foreground">
      <Wrap className="
        py-20
        sm:py-28
      "
      >
        <div className="max-w-2xl">
          <h2 className={sectionHeading}>{t('title')}</h2>
          <p className="mt-4 text-lg text-pretty text-band-muted">{t('description')}</p>
        </div>
        <dl className="
          mt-14 grid gap-10
          sm:grid-cols-2
          lg:grid-cols-4
        "
        >
          {RULES.map(id => (
            <div key={id} className="border-t border-band-muted/30 pt-5">
              <dt className="font-medium">{t(`${id}_title`)}</dt>
              <dd className="mt-2 text-sm/6 text-pretty text-band-muted">{t(`${id}_description`)}</dd>
            </div>
          ))}
        </dl>
      </Wrap>
    </section>
  );
};
