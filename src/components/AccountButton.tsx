'use client';

import { UserButton } from '@clerk/nextjs';
import { useSyncExternalStore } from 'react';

const noSubscribe = () => () => {};

/**
 * Clerk's account menu, drawn only once the page is hydrated. `UserButton` renders nothing until Clerk has
 * loaded, which never happens on the server but often has by the time React hydrates (Clerk's script is
 * cached), so the server's HTML and the client's first render disagreed and React threw a hydration error.
 * The server snapshot keeps the first client render empty like the server's; the button appears right after.
 */
export function AccountButton(props: React.ComponentProps<typeof UserButton>) {
  const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false);
  return hydrated ? <UserButton {...props} /> : null;
}
