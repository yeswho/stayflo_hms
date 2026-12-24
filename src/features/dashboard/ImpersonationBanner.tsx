'use client';

import { useClerk } from '@clerk/nextjs';
import { useTranslations } from 'next-intl';
import { useTransition } from 'react';
import { Button } from '@/components/ui/button';

/**
 * Shown on every staff page while StayFlo support is signed in as this user (FR-17.4, ADR-020). It stays
 * pinned to the bottom of the window so it can't scroll away, names whose account this is, says what the
 * session can't do, and ends the session (Clerk sign-out) in one click.
 */
export function ImpersonationBanner(props: { userName: string }) {
  const t = useTranslations('PropertyLayout');
  const clerk = useClerk();
  const [pending, start] = useTransition();
  return (
    <div
      role="region"
      aria-label={t('impersonating_label')}
      className="
        fixed inset-x-0 bottom-0 z-40 border-t border-signal-warn/50
        bg-background
        print:hidden
      "
    >
      <div className="
        flex flex-wrap items-center gap-x-4 gap-y-2 bg-signal-warn/10 px-4 py-2
        text-sm
        sm:px-6
      "
      >
        <p className="min-w-0 flex-1">
          <span className="font-medium">{t('impersonating_title', { name: props.userName })}</span>
          {' '}
          <span className="text-muted-foreground">{t('impersonating_body')}</span>
        </p>
        <Button
          type="button"
          size="sm"
          variant="outline"
          pending={pending}
          onClick={() => start(() => clerk.signOut({ redirectUrl: '/' }))}
        >
          {t('impersonating_end')}
        </Button>
      </div>
    </div>
  );
}
