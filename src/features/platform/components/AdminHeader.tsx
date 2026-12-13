import type { PlatformRole } from '@/server/platform';
import { UserButton } from '@clerk/nextjs';
import { useLocale, useTranslations } from 'next-intl';
import { LocaleSwitcher } from '@/components/LocaleSwitcher';
import { SlashIcon } from '@/components/SlashIcon';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import { Separator } from '@/components/ui/separator';
import { Link } from '@/libs/I18nNavigation';
import { Logo } from '@/templates/Logo';
import { getI18nPath } from '@/utils/Helpers';

/**
 * The /admin top bar: the StayFlo mark, "Platform" and the signed-in staff member's platform role, the admin
 * pages, then theme, language and the user menu. No organization or property switcher: /admin spans them all.
 */
export function AdminHeader(props: { role: PlatformRole }) {
  const t = useTranslations('AdminLayout');
  const locale = useLocale();
  return (
    <header className="sticky top-0 z-40 h-14 border-b bg-background">
      <div className="
        flex h-full items-center gap-2 px-3
        sm:px-4
      "
      >
        <Link
          href="/admin/queues"
          className="
            shrink-0 rounded-md outline-none
            focus-visible:ring-2 focus-visible:ring-ring
          "
          aria-label="StayFlo"
        >
          <Logo isTextHidden />
        </Link>
        <SlashIcon />
        <span className="text-sm font-medium">{t('platform')}</span>
        <span className="
          rounded-md border px-1.5 py-0.5 text-xs text-muted-foreground
        "
        >
          {t(`role_${props.role}`)}
        </span>
        <nav
          aria-label={t('nav_label')}
          className="ml-4 flex items-center gap-1 text-sm"
        >
          <Link
            href="/admin/queues"
            aria-current="page"
            className="
              rounded-md bg-secondary px-2.5 py-1 font-medium outline-none
              focus-visible:ring-2 focus-visible:ring-ring
            "
          >
            {t('queues')}
          </Link>
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <Link
            href="/dashboard"
            className="
              mr-2 rounded-md px-2 py-1 text-sm text-muted-foreground
              outline-none
              hover:text-foreground
              focus-visible:ring-2 focus-visible:ring-ring
              max-sm:hidden
            "
          >
            {t('to_dashboard')}
          </Link>
          <ThemeSwitcher />
          <LocaleSwitcher />
          <Separator orientation="vertical" className="mx-1 h-4" />
          <UserButton
            userProfileMode="navigation"
            userProfileUrl={getI18nPath('/dashboard/user-profile', locale)}
            appearance={{ elements: { rootBox: 'px-1.5 py-1' } }}
          />
        </div>
      </div>
    </header>
  );
}
