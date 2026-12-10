import type { GuestMenu as GuestMenuData, GuestTaxView } from '../queries';
import { useTranslations } from 'next-intl';
import { Link } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatMoney } from '@/utils/money';
import { toDevanagariDigits } from '@/utils/nepali-date';

type Locale = 'en' | 'ne';

/** Basis points as a percentage without trailing zeros: 1000 → 10%, 1250 → 12.5%. */
function percent(bps: number, locale: Locale) {
  const whole = Math.trunc(bps / 100);
  const fraction = String(bps % 100).padStart(2, '0').replace(/0+$/, '');
  const text = `${whole}${fraction ? `.${fraction}` : ''}%`;
  return locale === 'ne' ? toDevanagariDigits(text) : text;
}

/**
 * The sentences stating the taxes on menu prices (FR-20.3). One sentence when every item bills under
 * codes with the same taxes, which is the usual case (FOOD and BEV both carry service charge and VAT);
 * otherwise one per distinct set, naming the categories it applies to.
 */
function useTaxNotes(menu: GuestMenuData, locale: Locale) {
  const t = useTranslations('GuestMenu');
  // Browsers ship no Nepali list format (Chromium falls back to "and"), so Nepali joins with र
  const list = { format: (parts: string[]) => (locale === 'ne' && parts.length > 1 ? `${parts.slice(0, -1).join(', ')} र ${parts.at(-1)}` : new Intl.ListFormat('en', { type: 'conjunction' }).format(parts)) };
  const describe = (taxes: GuestTaxView[]) => {
    const name = (tax: GuestTaxView) => (tax.rateBps === null ? tax.name : `${tax.name} ${percent(tax.rateBps, locale)}`);
    const added = taxes.filter(tax => !tax.inclusive).map(name);
    const included = taxes.filter(tax => tax.inclusive).map(name);
    return [
      added.length > 0 ? t('tax_excluded', { taxes: list.format(added) }) : null,
      included.length > 0 ? t('tax_included', { taxes: list.format(included) }) : null,
    ].filter(Boolean).join(' ');
  };
  const groups = new Map<string, { text: string; categories: Set<string> }>();
  for (const item of menu.items) {
    const text = describe(menu.taxes[item.chargeCodeId] ?? []);
    const group = groups.get(text) ?? { text, categories: new Set<string>() };
    group.categories.add(item.categoryId);
    groups.set(text, group);
  }
  const named = (id: string) => {
    const category = menu.categories.find(c => c.id === id);
    return (locale === 'ne' ? category?.nameNe : null) ?? category?.name ?? '';
  };
  const notes = [...groups.values()].filter(group => group.text !== '');
  if (notes.length <= 1) {
    return notes.map(group => group.text);
  }
  return notes.map(group => `${list.format([...group.categories].map(named))}: ${group.text}`);
}

/**
 * The guest's room-service menu (FR-20.3, Unit 5.3), read-only until guest ordering (Unit 5.5). A phone
 * screen: the hotel and room, the language switch, the tax note, then the dishes by category.
 */
export function GuestMenu(props: { menu: GuestMenuData; token: string; locale: Locale }) {
  const t = useTranslations('GuestMenu');
  const { menu, locale } = props;
  const notes = useTaxNotes(menu, locale);
  const local = (en: string, ne: string | null) => (locale === 'ne' && ne ? ne : en);

  return (
    <main className="mx-auto min-h-dvh max-w-xl bg-background pb-16">
      <header className="flex items-start justify-between gap-4 px-5 pt-6 pb-4">
        <div className="min-w-0">
          <p className="truncate text-sm text-muted-foreground">{menu.propertyName}</p>
          <h1 className="mt-0.5 text-2xl font-semibold">{t('title')}</h1>
          <p className="mt-1 text-sm">
            {t('room')}
            {' '}
            <span className="num font-medium">{menu.roomNumber}</span>
          </p>
        </div>
        <LanguageSwitch token={props.token} locale={locale} />
      </header>

      {notes.length > 0 && (
        <div className="space-y-1 px-5 pb-4 text-sm text-muted-foreground">
          {notes.map(note => <p key={note}>{note}</p>)}
        </div>
      )}

      {menu.items.length === 0
        ? (
            <div className="
              mx-5 rounded-md border border-dashed bg-card px-5 py-8 text-sm
            "
            >
              <p className="font-medium">{t('empty_title')}</p>
              <p className="mt-1 text-muted-foreground">{t('call_reception')}</p>
            </div>
          )
        : (
            <>
              {menu.categories.length > 1 && (
                <nav
                  aria-label={t('categories_label')}
                  className="sticky top-0 z-10 border-y bg-background"
                >
                  <ul className="flex gap-1 overflow-x-auto px-3 py-2 text-sm">
                    {menu.categories.map(category => (
                      <li key={category.id} className="shrink-0">
                        <a
                          href={`#c-${category.id}`}
                          className="
                            block rounded-md px-2.5 py-1.5 whitespace-nowrap
                            text-muted-foreground
                            hover:bg-accent hover:text-foreground
                            focus-visible:outline-2 focus-visible:outline-ring
                          "
                        >
                          {local(category.name, category.nameNe)}
                        </a>
                      </li>
                    ))}
                  </ul>
                </nav>
              )}
              {menu.categories.map(category => (
                <section
                  key={category.id}
                  id={`c-${category.id}`}
                  aria-labelledby={`h-${category.id}`}
                  className="scroll-mt-14 pt-6"
                >
                  <h2
                    id={`h-${category.id}`}
                    className="px-5 pb-2 text-base font-semibold"
                  >
                    {local(category.name, category.nameNe)}
                  </h2>
                  <ul className="border-y bg-card">
                    {menu.items.filter(item => item.categoryId === category.id).map(item => (
                      <li
                        key={item.id}
                        className="
                          flex gap-4 border-b px-5 py-3.5
                          last:border-0
                        "
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-medium">
                            {local(item.name, item.nameNe)}
                            {item.isVeg && (
                              <span className="
                                ml-2 inline-block rounded-sm border px-1.5
                                align-[0.1em] text-xs font-normal
                                text-muted-foreground
                              "
                              >
                                {t('veg')}
                              </span>
                            )}
                          </p>
                          {local(item.description, item.descriptionNe) && (
                            <p className="mt-0.5 text-sm text-muted-foreground">{local(item.description, item.descriptionNe)}</p>
                          )}
                          <p className="mt-1 text-xs text-muted-foreground">{t('prep', { minutes: locale === 'ne' ? toDevanagariDigits(String(item.avgPrepMinutes)) : String(item.avgPrepMinutes) })}</p>
                        </div>
                        <p className="shrink-0 text-right num font-medium">{formatMoney(BigInt(item.priceMinor), menu.currency, locale)}</p>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              <p className="px-5 pt-8 text-sm text-muted-foreground">{t('call_reception')}</p>
            </>
          )}
    </main>
  );
}

/** English and Nepali, each in its own language; the current one is marked, not linked. */
function LanguageSwitch(props: { token: string; locale: Locale }) {
  const t = useTranslations('GuestMenu');
  const options: { locale: Locale; label: string }[] = [{ locale: 'en', label: 'English' }, { locale: 'ne', label: 'नेपाली' }];
  return (
    <nav aria-label={t('language_label')} className="shrink-0">
      <ul className="flex rounded-md border bg-card p-0.5 text-sm">
        {options.map(option => (
          <li key={option.locale}>
            {option.locale === props.locale
              ? (
                  <span
                    aria-current="true"
                    lang={option.locale}
                    className="
                      block rounded-sm bg-primary px-2.5 py-1
                      text-primary-foreground
                    "
                  >
                    {option.label}
                  </span>
                )
              : (
                  <Link
                    href={`/r/${props.token}`}
                    locale={option.locale}
                    lang={option.locale}
                    className={cn(`
                      block rounded-sm px-2.5 py-1 text-muted-foreground
                    `, `
                      hover:text-foreground
                      focus-visible:outline-2 focus-visible:outline-ring
                    `)}
                  >
                    {option.label}
                  </Link>
                )}
          </li>
        ))}
      </ul>
    </nav>
  );
}

/**
 * One page for every reason the menu can't be shown (unknown or replaced code, inactive room, no checked-in
 * stay), so a code reveals nothing about who is staying.
 */
export function GuestMenuUnavailable() {
  const t = useTranslations('GuestMenu');
  return (
    <main className="
      flex min-h-dvh items-center justify-center bg-background px-6 py-12
    "
    >
      <section
        aria-labelledby="unavailable"
        className="w-full max-w-sm space-y-2 rounded-lg border bg-card p-6"
      >
        <h1 id="unavailable" className="text-lg font-semibold">{t('unavailable_title')}</h1>
        <p className="text-sm text-muted-foreground">{t('unavailable_body')}</p>
      </section>
    </main>
  );
}
