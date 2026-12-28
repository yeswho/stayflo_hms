import { useTranslations } from 'next-intl';
import { LocaleSwitcher } from '@/components/LocaleSwitcher';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import { buttonVariants } from '@/components/ui/buttonVariants';
import { Separator } from '@/components/ui/separator';
import { Link } from '@/libs/I18nNavigation';
import { Logo } from './Logo';
import { Wrap } from './Wrap';

const SECTIONS = ['product', 'markets', 'pricing', 'faq'] as const;

/**
 * The home page's top bar: a translucent layer the page scrolls under, with the same theme and language
 * switches as the staff app's header.
 */
export const Navbar = () => {
  const t = useTranslations('Navbar');

  return (
    <>
      <a
        href="#main"
        className="
          fixed top-2 left-2 z-50 -translate-y-16 rounded-md bg-primary px-3
          py-2 text-sm text-primary-foreground outline-none
          focus-visible:translate-y-0 focus-visible:ring-2
          focus-visible:ring-ring focus-visible:ring-offset-2
        "
      >
        {t('skip')}
      </a>
      <header className="
        sticky top-0 z-40 border-b bg-background/80 backdrop-blur-md
        backdrop-saturate-150
      "
      >
        <Wrap className="flex h-14 items-center gap-6">
          <Link
            href="/"
            aria-label="StayFlo"
            className="
              -m-1 shrink-0 rounded-md p-1 outline-none
              focus-visible:ring-2 focus-visible:ring-ring
              [&_div]:text-lg
              [&_svg]:size-7
            "
          >
            <Logo />
          </Link>
          <nav
            aria-label={t('nav_label')}
            className="max-md:hidden"
          >
            <ul className="flex items-center gap-1 text-sm">
              {SECTIONS.map(id => (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    className="
                      rounded-md px-2.5 py-1.5 text-muted-foreground
                      transition-colors outline-none
                      hover:bg-accent hover:text-foreground
                      focus-visible:ring-2 focus-visible:ring-ring
                    "
                  >
                    {t(id)}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <div className="ml-auto flex items-center gap-1">
            <ThemeSwitcher />
            <LocaleSwitcher />
            <Separator
              orientation="vertical"
              className="
                mx-1 h-4
                max-sm:hidden
              "
            />
            <Link
              href="/sign-in"
              className={buttonVariants({ variant: 'ghost', size: 'sm', className: 'max-sm:hidden' })}
            >
              {t('sign_in')}
            </Link>
            <Link href="/sign-up" className={buttonVariants({ size: 'sm', className: 'ml-1' })}>
              {t('sign_up')}
            </Link>
          </div>
        </Wrap>
      </header>
    </>
  );
};
