'use client';

import type { PartnerAccess as Access, PartnerUserRow } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { StatusBadge } from '@/components/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatInstant } from '@/utils/nepali-date';
import { InvitePartnerInput } from '../model';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type PropertyRef = { propertySlug: string; propertyId: string };

const th = 'px-4 py-2 font-medium';
const check = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;
const STATUS_TONE = { invited: 'info', active: 'ok', revoked: 'neutral' } as const;

/**
 * A company account's partner portal (Unit 12.2) on its city ledger page: who may sign in to book for it,
 * and the plans it books there. Read-only without `city_ledger.manage` (each action null).
 */
export function PartnerAccess(props: {
  accountId: string;
  accountName: string;
  access: Access;
  property: PropertyRef;
  timezone: string;
  actions: { invite: PropertyAction | null; revoke: PropertyAction | null; setPlans: PropertyAction | null };
}) {
  const t = useTranslations('PartnerAccess');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [inviting, setInviting] = useState(false);
  const [key, setKey] = useState('');
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [revoking, startRevoking] = useTransition();
  // Ending access takes a second press, like cancelling a booking: one stray click shouldn't cut an agent off
  const [confirming, setConfirming] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const linkedBefore = props.access.plans.filter(p => p.linked).map(p => p.id);
  const [chosen, setChosen] = useState<string[]>(linkedBefore);
  const changed = chosen.length !== linkedBefore.length || chosen.some(id => !linkedBefore.includes(id));
  const people = props.access.users;

  const revoke = (user: PartnerUserRow) => {
    setNotice(null);
    startRevoking(async () => {
      const result = await props.actions.revoke!({ ...props.property, input: { memberId: user.id } });
      setConfirming(null);
      setNotice(result.ok ? { text: t('revoked', { name: user.name }), error: false } : { text: t('error_generic'), error: true });
      router.refresh();
    });
  };
  const savePlans = () => {
    setNotice(null);
    startSaving(async () => {
      const result = await props.actions.setPlans!({ ...props.property, input: { companyAccountId: props.accountId, ratePlanIds: chosen } });
      setNotice(result.ok ? { text: t('plans_saved', { count: chosen.length }), error: false } : { text: t('error_generic'), error: true });
      router.refresh();
    });
  };
  const status = (user: PartnerUserRow) => {
    if (user.status === 'active' && user.claimedAt) {
      return t('status_active_since', { date: formatInstant(user.claimedAt, locale, props.timezone) });
    }
    return t(`status_${user.status}`);
  };

  return (
    <section aria-labelledby="partner-portal" className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="space-y-1">
          <h2 id="partner-portal" className="text-base font-semibold">{t('title')}</h2>
          <p className="max-w-prose text-sm text-muted-foreground">{t('description', { name: props.accountName })}</p>
        </div>
        {props.actions.invite && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setKey(crypto.randomUUID());
              setNotice(null);
              setInviting(true);
            }}
          >
            {t('invite')}
          </Button>
        )}
      </div>
      {notice && (
        <p
          role={notice.error ? 'alert' : 'status'}
          className={cn('text-sm', notice.error
            ? `text-destructive`
            : `text-muted-foreground`)}
        >
          {notice.text}
        </p>
      )}

      {people.length === 0
        ? (
            <p className="
              rounded-md border bg-card px-4 py-6 text-sm text-muted-foreground
            "
            >
              {t('no_users')}
            </p>
          )
        : (
            <div className="overflow-x-auto rounded-md border bg-card">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('users')}</caption>
                <thead className="text-left text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th scope="col" className={th}>{t('col_name')}</th>
                    <th
                      scope="col"
                      className={cn(th, `
                        hidden
                        sm:table-cell
                      `)}
                    >
                      {t('col_email')}
                    </th>
                    <th scope="col" className={th}>{t('col_status')}</th>
                    {props.actions.revoke && (
                      <th scope="col" className={th}>
                        <span className="sr-only">
                          {t('col_actions')}
                        </span>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {people.map(user => (
                    <tr
                      key={user.id}
                      className={cn('align-top', user.status === 'revoked' && `
                        text-muted-foreground
                      `)}
                    >
                      <td className="px-4 py-2">
                        {user.name}
                        <span className="
                          block text-xs break-all text-muted-foreground
                          sm:hidden
                        "
                        >
                          {user.email}
                        </span>
                      </td>
                      <td className="
                        hidden px-4 py-2 break-all
                        sm:table-cell
                      "
                      >
                        {user.email}
                      </td>
                      <td className="px-4 py-2"><StatusBadge tone={STATUS_TONE[user.status]}>{status(user)}</StatusBadge></td>
                      {props.actions.revoke && (
                        <td className="px-2 py-1 text-right">
                          {user.status !== 'revoked' && confirming !== user.id && (
                            <Button type="button" size="sm" variant="ghost" disabled={revoking} onClick={() => setConfirming(user.id)} aria-label={t('revoke_user', { name: user.name })}>
                              {t('revoke')}
                            </Button>
                          )}
                          {user.status !== 'revoked' && confirming === user.id && (
                            <span className="inline-flex items-center gap-1">
                              <Button type="button" size="sm" variant="destructive" pending={revoking} onClick={() => revoke(user)} aria-label={t('revoke_confirm_user', { name: user.name })}>
                                {t('revoke_confirm')}
                              </Button>
                              <Button type="button" size="sm" variant="ghost" disabled={revoking} onClick={() => setConfirming(null)}>{t('keep')}</Button>
                            </span>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium">{t('plans')}</legend>
        <p className="max-w-prose text-sm text-muted-foreground">{t('plans_hint')}</p>
        {props.access.plans.length === 0
          ? <p className="text-sm text-muted-foreground">{t('no_plans')}</p>
          : (
              <ul className="
                grid gap-2
                sm:grid-cols-2
              "
              >
                {props.access.plans.map(plan => (
                  <li key={plan.id}>
                    <label className="
                      flex items-center gap-2 rounded-md border bg-card px-3
                      py-2 text-sm
                    "
                    >
                      <input
                        type="checkbox"
                        className={check}
                        disabled={!props.actions.setPlans}
                        checked={chosen.includes(plan.id)}
                        onChange={event => setChosen(ids => (event.target.checked ? [...ids, plan.id] : ids.filter(id => id !== plan.id)))}
                      />
                      <span className="num font-medium">{plan.code}</span>
                      <span className="min-w-0 flex-1 truncate">{plan.name}</span>
                      {plan.isPrivate && (
                        <Badge
                          variant="outline"
                          className="font-normal"
                        >
                          {t('negotiated')}
                        </Badge>
                      )}
                    </label>
                  </li>
                ))}
              </ul>
            )}
        {props.actions.setPlans && props.access.plans.length > 0 && (
          <Button type="button" size="sm" disabled={!changed} pending={saving} onClick={savePlans}>{saving ? t('saving') : t('save_plans')}</Button>
        )}
      </fieldset>

      <Sheet open={inviting} onOpenChange={setInviting}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {inviting && props.actions.invite && (
            <InviteForm
              accountId={props.accountId}
              accountName={props.accountName}
              property={props.property}
              invite={props.actions.invite}
              submissionKey={key}
              onDone={(name) => {
                setInviting(false);
                setNotice({ text: t('invited', { name }), error: false });
                router.refresh();
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </section>
  );
}

function InviteForm(props: {
  accountId: string;
  accountName: string;
  property: PropertyRef;
  invite: PropertyAction;
  submissionKey: string;
  onDone: (name: string) => void;
}) {
  const t = useTranslations('PartnerAccess');
  const [values, setValues] = useState({ name: '', email: '' });
  const form = useActionForm(
    InvitePartnerInput,
    input => props.invite({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(values.name.trim()),
    {
      explain: (field, reason) => ({
        name: t('error_name'),
        email: reason === 'active' ? t('error_already_active') : reason === 'invited' ? t('error_already_invited') : t('error_email'),
        companyAccountId: reason === 'inactive' ? t('error_inactive') : t('error_generic'),
      } as Record<string, string>)[field],
    },
  );
  const err = form.fieldErrors;

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ companyAccountId: props.accountId, ...values });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('invite_title')}</SheetTitle>
        <SheetDescription>{t('invite_description', { name: props.accountName })}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        <Field id="pi-name" label={t('name')} error={err.name} required>
          <Input id="pi-name" value={values.name} onChange={event => setValues(v => ({ ...v, name: event.target.value }))} aria-required="true" autoComplete="off" {...describedBy('pi-name', err.name)} />
        </Field>
        <Field id="pi-email" label={t('email')} hint={t('email_hint')} error={err.email} required>
          <Input id="pi-email" type="email" value={values.email} onChange={event => setValues(v => ({ ...v, email: event.target.value }))} aria-required="true" autoComplete="off" {...describedBy('pi-email', err.email, true)} />
        </Field>
        {err.companyAccountId && (
          <p
            role="alert"
            className="text-sm text-destructive"
          >
            {err.companyAccountId}
          </p>
        )}
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{form.pending ? t('sending') : t('send_invite')}</Button>
      </SheetFooter>
    </form>
  );
}
