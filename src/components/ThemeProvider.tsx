'use client';

import { ThemeProvider as NextThemes } from 'next-themes';
import { usePathname } from 'next/navigation';

/**
 * Staff surfaces and the StayFlo home page follow the user's theme (both carry the theme switch). Sign-in
 * and the guest QR menu stay light: Clerk's forms and a guest's phone have no switch.
 */
const THEMED_PATH = /^\/(?:[a-z]{2}(?:\/|$))?(?:(?:dashboard|admin|onboarding)(?:\/|$)|$)/;

/**
 * Light, dark or system theme for the staff app and the home page (next-themes, class strategy). The blocking script it
 * renders sets `html.dark` before first paint, so there is no flash of the wrong theme.
 */
export function ThemeProvider(props: { children: React.ReactNode }) {
  const pathname = usePathname() ?? '/';
  return (
    <NextThemes
      attribute="class"
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
      forcedTheme={THEMED_PATH.test(pathname) ? undefined : 'light'}
      // The script only matters in the server HTML, where it runs before first paint. When React renders
      // the root layout again in the browser, an inert type stops React 19 warning that it won't run.
      scriptProps={{ type: typeof window === 'undefined' ? 'text/javascript' : 'application/json', suppressHydrationWarning: true }}
    >
      {props.children}
    </NextThemes>
  );
}
