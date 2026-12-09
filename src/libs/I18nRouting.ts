import { defineRouting } from 'next-intl/routing';
import { AllLocales, AppConfig } from '@/utils/AppConfig';

export const routing = defineRouting({
  locales: AllLocales,
  localePrefix: AppConfig.i18n.localePrefix,
  defaultLocale: AppConfig.i18n.defaultLocale,
});

/**
 * The locale prefix at the start of `pathname` (`/ne`, `/en`), or '' when the path has none
 * (default locale with `localePrefix: 'as-needed'`). Used to keep the locale on proxy redirects.
 */
export function getLocalePrefix(pathname: string): string {
  const segment = pathname.split('/')[1] ?? '';
  return (routing.locales as readonly string[]).includes(segment) ? `/${segment}` : '';
}
