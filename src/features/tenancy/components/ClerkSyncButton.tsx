'use client';

import type { ActionResult } from '@/server/action';
import { RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { useRouter } from '@/libs/I18nNavigation';

type Summary = { added: number; updated: number; removed: number; unchanged: number };

/**
 * Staff page, org admins: copies the organization's members from Clerk, for when the webhook missed
 * them (a new or reset database). Property roles stay as they are.
 */
export function ClerkSyncButton(props: { sync: () => Promise<ActionResult<Summary>> }) {
  const t = useTranslations('StaffPage');
  const router = useRouter();
  const [busy, startBusy] = useTransition();
  const [status, setStatus] = useState<{ kind: 'done' | 'error'; message: string } | null>(null);

  const run = () => {
    setStatus(null);
    startBusy(async () => {
      const result = await props.sync();
      if (!result.ok) {
        setStatus({
          kind: 'error',
          message: result.error.code === 'FORBIDDEN'
            ? t('sync_error_forbidden')
            : result.error.fieldErrors?.clerk ? t('sync_error_unreachable') : t('sync_error_generic'),
        });
        return;
      }
      const { added, updated, removed } = result.data;
      setStatus({ kind: 'done', message: added + updated + removed === 0 ? t('sync_none') : t('sync_done', { added, updated, removed }) });
      router.refresh();
    });
  };

  return (
    <>
      <p
        aria-live="polite"
        role={status?.kind === 'error' ? 'alert' : undefined}
        className={status
          ? (status.kind === 'error'
              ? 'text-sm text-destructive'
              : `text-sm text-muted-foreground`)
          : 'sr-only'}
      >
        {status?.message}
      </p>
      <Button type="button" variant="outline" pending={busy} onClick={run} title={t('sync_hint')}>
        <RefreshCw aria-hidden="true" />
        {t('sync_button')}
      </Button>
    </>
  );
}
