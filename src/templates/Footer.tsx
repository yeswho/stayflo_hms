import { useTranslations } from 'next-intl';
import { Link } from '@/libs/I18nNavigation';
import { AppConfig } from '@/utils/AppConfig';
import { Logo } from './Logo';
import { Wrap } from './Wrap';

// Tall enough to tap on a phone (44px rows), flush on a desktop
const link = `
  inline-flex min-h-11 items-center rounded-sm text-muted-foreground
  sm:min-h-0 transition-colors outline-none
  hover:text-foreground
  focus-visible:ring-2 focus-visible:ring-ring
`;

export const Footer = () => {
  const t = useTranslations('Footer');
  const nav = useTranslations('Navbar');

  return (
    <footer className="border-t">
      <Wrap className="
        flex flex-col gap-6 py-10 text-sm
        sm:flex-row sm:items-center sm:justify-between
      "
      >
        <div className="
          flex items-center gap-4
          [&_div]:text-base
          [&_svg]:size-6
        "
        >
          <Logo />
          <span className="text-muted-foreground">
            {t('footer_text', { year: new Date().getFullYear(), name: AppConfig.name })}
          </span>
        </div>
        <nav aria-label={t('nav_label')}>
          <ul className="flex flex-wrap gap-x-6">
            {(['product', 'markets', 'pricing', 'faq', 'contact'] as const).map(id => (
              <li key={id}><a href={`#${id}`} className={link}>{nav(id)}</a></li>
            ))}
            <li><Link href="/sign-in" className={link}>{nav('sign_in')}</Link></li>
          </ul>
        </nav>
      </Wrap>
    </footer>
  );
};
