import { useLocale } from 'next-intl';
import { AccountButton } from '@/components/AccountButton';
import { BrandLogo } from '@/components/BrandLogo';
import { LocaleSwitcher } from '@/components/LocaleSwitcher';
import { SlashIcon } from '@/components/SlashIcon';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';
import { Separator } from '@/components/ui/separator';
import { Link } from '@/libs/I18nNavigation';
import { Logo } from '@/templates/Logo';
import { getI18nPath } from '@/utils/Helpers';
import { OrganizationMenu } from './OrganizationMenu';

/**
 * The app's one top bar: the StayFlo mark, organization and property switchers, then (in a property)
 * the business date; on the right the theme, language and user menus. The shell passes its drawer button
 * as `leading` and the business date as `status`.
 */
export function AppHeader(props: {
  propertySwitcher: React.ReactNode;
  leading?: React.ReactNode;
  status?: React.ReactNode;
  /** The group's own logo (Unit 7.4), shown in place of the StayFlo mark. */
  logoUrl?: string | null;
  orgName?: string | null;
}) {
  const locale = useLocale();
  return (
    <header className="
      sticky top-0 z-40 h-14 border-b bg-background
      print:hidden
    "
    >
      <div className="
        flex h-full items-center gap-2 px-3
        sm:px-4
      "
      >
        {props.leading}
        <Link
          href="/dashboard"
          className="
            shrink-0 rounded-md outline-none
            focus-visible:ring-2 focus-visible:ring-ring
            max-sm:hidden
          "
          aria-label={props.logoUrl ? props.orgName ?? 'StayFlo' : 'StayFlo'}
        >
          {props.logoUrl
            ? (
                <BrandLogo
                  src={props.logoUrl}
                  className="h-7 max-w-32 object-contain"
                />
              )
            : <Logo isTextHidden />}
        </Link>
        <SlashIcon />
        <OrganizationMenu />
        <SlashIcon />
        {props.propertySwitcher}
        <div className="ml-auto flex items-center gap-1">
          {props.status}
          <ThemeSwitcher />
          <LocaleSwitcher />
          <Separator orientation="vertical" className="mx-1 h-4" />
          <AccountButton
            userProfileMode="navigation"
            userProfileUrl={getI18nPath('/dashboard/user-profile', locale)}
            afterSwitchSessionUrl="/dashboard"
            appearance={{ elements: { rootBox: 'px-1.5 py-1' } }}
          />
        </div>
      </div>
    </header>
  );
}
