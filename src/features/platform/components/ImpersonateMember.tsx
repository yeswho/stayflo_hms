'use client';

import type { ActionResult } from '@/server/action';
import { Copy, ExternalLink } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, textareaClass } from '@/components/form/fieldProps';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';

type Call = (call: { input: unknown }) => Promise<ActionResult<unknown>>;
type Link = { url: string; userName: string; linkMinutes: number; sessionMinutes: number };

/** The shortest reason the server accepts (ImpersonateInput). */
const REASON_MIN = 10;

/**
 * "Sign in as" for one member on /admin/organizations/[orgId] (FR-17.4, ADR-020). The side sheet asks for the
 * reason, says what the session can't do, then shows the one-time Clerk link to open in a private window.
 * The link is never stored; closing the sheet forgets it.
 */
export function ImpersonateMember(props: { orgId: string; userId: string; name: string; call: Call }) {
  const t = useTranslations('AdminOrgs');
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState<Link | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();

  const reset = (value: boolean) => {
    setOpen(value);
    if (!value) {
      setReason('');
      setReasonError(null);
      setError(null);
      setLink(null);
      setCopied(false);
    }
  };

  const submit = () => {
    setError(null);
    if (reason.trim().length < REASON_MIN) {
      setReasonError(t('error_impersonate_reason', { min: REASON_MIN }));
      return;
    }
    setReasonError(null);
    start(async () => {
      const result = await props.call({ input: { id: props.orgId, userId: props.userId, reason } });
      if (result.ok) {
        setLink(result.data as Link);
        return;
      }
      const fields = result.error.fieldErrors ?? {};
      setError(
        result.error.code === 'FORBIDDEN'
          ? t('error_impersonate_forbidden')
          : fields.clerk
            ? t('error_impersonate_clerk')
            : fields.userId?.includes('not_member') ? t('error_not_member') : t('error_generic'),
      );
    });
  };

  return (
    <>
      <Button type="button" size="sm" variant="ghost" onClick={() => reset(true)}>
        {t('impersonate')}
        <span className="sr-only">{`: ${props.name}`}</span>
      </Button>
      <Sheet open={open} onOpenChange={reset}>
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
              submit();
            }}
          >
            <SheetHeader className="px-5 pt-5">
              <SheetTitle>{t('impersonate_title', { name: props.name })}</SheetTitle>
              <SheetDescription>{t('impersonate_description')}</SheetDescription>
            </SheetHeader>
            <div className="flex flex-1 flex-col gap-4 px-5 py-4 text-sm">
              <ul className="
                list-disc space-y-1 pl-5 text-muted-foreground
                marker:text-border
              "
              >
                <li>{t('impersonate_blocked')}</li>
                <li>{t('impersonate_recorded')}</li>
                <li>{t('impersonate_admin_hidden')}</li>
              </ul>
              {link
                ? (
                    <div className="rounded-md border px-4 py-3">
                      <p className="font-medium">{t('link_ready', { name: link.userName })}</p>
                      <p className="mt-1 text-muted-foreground">
                        {t('link_rules', { link: link.linkMinutes, session: link.sessionMinutes })}
                      </p>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button
                          type="button"
                          size="sm"
                          onClick={async () => {
                            await navigator.clipboard.writeText(link.url);
                            setCopied(true);
                          }}
                        >
                          <Copy aria-hidden="true" />
                          {t('copy_link')}
                        </Button>
                        <Button asChild size="sm" variant="outline">
                          <a href={link.url} target="_blank" rel="noopener noreferrer">
                            {t('open_session')}
                            <ExternalLink aria-hidden="true" />
                          </a>
                        </Button>
                      </div>
                      <p
                        aria-live="polite"
                        className={copied
                          ? `mt-2 text-muted-foreground`
                          : `sr-only`}
                      >
                        {copied ? t('link_copied') : ''}
                      </p>
                    </div>
                  )
                : (
                    <Field id={`imp-reason-${props.userId}`} label={t('reason_label')} hint={t('impersonate_reason_hint')} error={reasonError ?? undefined} required>
                      <textarea
                        id={`imp-reason-${props.userId}`}
                        className={textareaClass}
                        value={reason}
                        aria-required
                        onChange={event => setReason(event.target.value)}
                        {...describedBy(`imp-reason-${props.userId}`, reasonError ?? undefined, true)}
                      />
                    </Field>
                  )}
              {error && <p role="alert" className="text-destructive">{error}</p>}
            </div>
            {!link && (
              <SheetFooter className="border-t px-5 py-4">
                <Button type="submit" pending={pending}>{t('create_link')}</Button>
              </SheetFooter>
            )}
          </form>
        </SheetContent>
      </Sheet>
    </>
  );
}
