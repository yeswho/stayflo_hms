import { useTranslations } from 'next-intl';
import { AccountButton } from '@/components/AccountButton';
import { LocaleSwitcher } from '@/components/LocaleSwitcher';
import { SlashIcon } from '@/components/SlashIcon';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import { Separator } from '@/components/ui/separator';
import { Link } from '@/libs/I18nNavigation';
import { Logo } from '@/templates/Logo';

/**
 * The partner portal's top bar (Unit 12.2): the StayFlo mark, "Partner portal", then theme, language and the
 * user menu. The profile opens in a modal: a partner has no dashboard to go to.
 */
export function PortalHeader() {
  const t = useTranslations('Portal');
  return (
    <header className="sticky top-0 z-40 h-14 border-b bg-background">
      <div className="
        mx-auto flex h-full max-w-6xl items-center gap-2 px-3
        sm:px-4
      "
      >
        <Link
          href="/portal"
          className="
            shrink-0 rounded-md outline-none
            focus-visible:ring-2 focus-visible:ring-ring
          "
          aria-label={t('home')}
        >
          <Logo isTextHidden />
        </Link>
        <SlashIcon />
        <span className="text-sm font-medium">{t('portal')}</span>
        <div className="ml-auto flex items-center gap-1">
          <ThemeSwitcher />
          <LocaleSwitcher />
          <Separator orientation="vertical" className="mx-1 h-4" />
          <AccountButton userProfileMode="modal" appearance={{ elements: { rootBox: 'px-1.5 py-1' } }} />
        </div>
      </div>
    </header>
  );
}
