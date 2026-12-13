'use client';

import type { OrgStatus } from '../tenantModel';
import type { ActionResult } from '@/server/action';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, textareaClass } from '@/components/form/fieldProps';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';

type Call = (call: { input: unknown }) => Promise<ActionResult<unknown>>;
export type OrgActionCalls = { suspend: Call; reactivate: Call; resync: Call };

/**
 * A superadmin's actions on one hotel group: suspend (with a reason, in a side sheet: it stops every write
 * the group's staff make), reactivate, and re-sync its members from Clerk.
 */
export function OrgActions(props: { orgId: string; orgName: string; status: OrgStatus; actions: OrgActionCalls }) {
  const t = useTranslations('AdminOrgs');
  const router = useRouter();
  const [suspending, setSuspending] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [pendingWhat, setPendingWhat] = useState<'resync' | 'reactivate' | 'suspend' | null>(null);

  const run = (what: 'resync' | 'reactivate' | 'suspend', call: () => Promise<ActionResult<unknown>>, done: (data: unknown) => string) => {
    setNotice(null);
    setError(null);
    setPendingWhat(what);
    start(async () => {
      const result = await call();
      setPendingWhat(null);
      if (result.ok) {
        setNotice(done(result.data));
        setSuspending(false);
        router.refresh();
        return;
      }
      const message = result.error.code === 'FORBIDDEN'
        ? t('error_forbidden')
        : result.error.fieldErrors?.clerk ? t('error_clerk') : result.error.code === 'CONFLICT' ? t('error_changed') : t('error_generic');
      if (what === 'suspend') {
        setReasonError(result.error.code === 'VALIDATION_ERROR' ? t('error_reason') : message);
      } else {
        setError(message);
      }
    });
  };

  const suspend = () => {
    if (reason.trim().length < 3) {
      setReasonError(t('error_reason'));
      return;
    }
    setReasonError(null);
    run('suspend', () => props.actions.suspend({ input: { id: props.orgId, reason } }), () => t('suspended_notice', { name: props.orgName }));
  };

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          pending={pendingWhat === 'resync'}
          disabled={pending}
          onClick={() => run('resync', () => props.actions.resync({ input: { id: props.orgId } }), (data) => {
            const s = data as { added: number; updated: number; removed: number };
            return t('resynced', { added: s.added, updated: s.updated, removed: s.removed });
          })}
        >
          {t('resync')}
        </Button>
        {props.status === 'active' && (
          <Button type="button" size="sm" variant="destructive" disabled={pending} onClick={() => setSuspending(true)}>{t('suspend')}</Button>
        )}
        {props.status === 'suspended' && (
          <Button
            type="button"
            size="sm"
            pending={pendingWhat === 'reactivate'}
            disabled={pending}
            onClick={() => run('reactivate', () => props.actions.reactivate({ input: { id: props.orgId } }), () => t('reactivated_notice', { name: props.orgName }))}
          >
            {t('reactivate')}
          </Button>
        )}
      </div>
      <p aria-live="polite" className={notice ? 'text-sm' : 'sr-only'}>{notice}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      <Sheet open={suspending} onOpenChange={setSuspending}>
        <SheetContent className="
          w-full gap-0
          sm:max-w-md
        "
        >
          <form
            noValidate
            className="flex min-h-full flex-col"
            onSubmit={(event) => {
              event.preventDefault();
              suspend();
            }}
          >
            <SheetHeader className="px-5 pt-5">
              <SheetTitle>{t('suspend_title', { name: props.orgName })}</SheetTitle>
              <SheetDescription>{t('suspend_description')}</SheetDescription>
            </SheetHeader>
            <div className="flex-1 px-5 py-4">
              <Field id="org-reason" label={t('reason_label')} hint={t('reason_hint')} error={reasonError ?? undefined} required>
                <textarea
                  id="org-reason"
                  className={textareaClass}
                  value={reason}
                  aria-required
                  onChange={event => setReason(event.target.value)}
                  {...describedBy('org-reason', reasonError ?? undefined, true)}
                />
              </Field>
            </div>
            <SheetFooter className="border-t px-5 py-4">
              <Button type="submit" variant="destructive" pending={pendingWhat === 'suspend'}>{t('suspend_submit')}</Button>
            </SheetFooter>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  );
}
