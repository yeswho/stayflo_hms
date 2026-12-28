'use client';

import type { BillingOptions, WindowBilling as Window } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Field } from '@/components/form/Field';
import { selectClass } from '@/components/form/fieldProps';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { formatMoney, toMinor } from '@/utils/money';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type PropertyRef = { propertySlug: string; propertyId: string };

/**
 * Which company account each folio window is billed to (Unit 11.3). A billed window's balance moves to the
 * city ledger at check-out by itself; a window can also be moved now (a house account, or a stay already
 * checked out). Shown under the folio when the user can bill windows, or when one is billed.
 */
export function WindowBilling(props: {
  options: BillingOptions;
  currency: string;
  property: PropertyRef;
  /** Null without city_ledger.transfer: the links show, nothing changes them. */
  actions: { link: PropertyAction; transfer: PropertyAction } | null;
}) {
  const t = useTranslations('CityLedger');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [editing, setEditing] = useState<Window | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { windows, accounts } = props.options;
  if (!props.actions && windows.every(w => !w.companyAccountId)) {
    return null;
  }
  const many = windows.length > 1;

  return (
    <section aria-labelledby="billing-heading" className="mt-8 space-y-3">
      <div className="space-y-1">
        <h2 id="billing-heading" className="text-base font-semibold">{t('billing_title')}</h2>
        <p className="text-sm text-muted-foreground">{t('billing_description')}</p>
      </div>
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      <ul className="divide-y rounded-md border bg-card">
        {windows.map(w => (
          <li
            key={w.folioId}
            className="
              flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4
              py-3 text-sm
            "
          >
            <div className="min-w-0">
              {many && <span className="block text-xs text-muted-foreground">{t('window', { number: w.windowNo, payee: w.payeeName })}</span>}
              {w.companyAccountId
                ? (
                    <span>
                      {t('billed_to')}
                      {' '}
                      <Link
                        href={`/dashboard/${props.property.propertySlug}/city-ledger/${w.companyAccountId}`}
                        className="
                          font-medium underline-offset-4
                          hover:underline
                          focus-visible:outline-2 focus-visible:outline-offset-2
                          focus-visible:outline-ring
                        "
                      >
                        {w.companyName}
                      </Link>
                    </span>
                  )
                : <span className="text-muted-foreground">{t('not_billed')}</span>}
            </div>
            {props.actions && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setNotice(null);
                  setEditing(w);
                }}
              >
                {w.companyAccountId ? t('change_billing') : t('bill_to_account')}
              </Button>
            )}
          </li>
        ))}
      </ul>

      {props.actions && (
        <Sheet open={editing !== null} onOpenChange={next => !next && setEditing(null)}>
          <SheetContent className="
            w-full gap-0 overflow-y-auto
            sm:max-w-md
          "
          >
            {editing && (
              <BillingForm
                window={editing}
                accounts={accounts}
                currency={props.currency}
                locale={locale}
                property={props.property}
                actions={props.actions}
                onDone={(message) => {
                  setEditing(null);
                  setNotice(message);
                  router.refresh();
                }}
              />
            )}
          </SheetContent>
        </Sheet>
      )}
    </section>
  );
}

function BillingForm(props: {
  window: Window;
  accounts: BillingOptions['accounts'];
  currency: string;
  locale: 'en' | 'ne';
  property: PropertyRef;
  actions: { link: PropertyAction; transfer: PropertyAction };
  onDone: (message: string) => void;
}) {
  const t = useTranslations('CityLedger');
  const w = props.window;
  const [accountId, setAccountId] = useState(w.companyAccountId ?? props.accounts[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, startPending] = useTransition();
  const [which, setWhich] = useState<'link' | 'unlink' | 'transfer' | null>(null);
  const balance = BigInt(w.balanceMinor);
  const owed = formatMoney(balance, props.currency, props.locale);
  const name = props.accounts.find(a => a.id === accountId)?.name ?? '';
  const run = (kind: 'link' | 'unlink' | 'transfer') => {
    setError(null);
    setWhich(kind);
    startPending(async () => {
      const result = kind === 'transfer'
        ? await props.actions.transfer({ ...props.property, input: { folioId: w.folioId, companyAccountId: accountId }, idempotencyKey: crypto.randomUUID() })
        : await props.actions.link({ ...props.property, input: { folioId: w.folioId, companyAccountId: kind === 'unlink' ? null : accountId }, idempotencyKey: crypto.randomUUID() });
      if (result.ok) {
        props.onDone(kind === 'transfer' ? t('moved', { amount: owed, name }) : kind === 'unlink' ? t('unlinked') : t('linked', { name }));
        return;
      }
      const reasons = Object.values(result.error.fieldErrors ?? {}).flat();
      const [reason, detail] = reasons;
      setError(reason === 'over_credit_limit'
        ? t('error_over_limit', { available: detail ? formatMoney(toMinor(detail, props.currency), props.currency, props.locale) : '' })
        : reason === 'nothing_owed' ? t('error_nothing_owed') : reason === 'inactive' ? t('error_inactive') : t('error_generic'));
    });
  };

  return (
    <div className="flex min-h-full flex-col">
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('billing_sheet_title')}</SheetTitle>
        <SheetDescription>{t('billing_sheet_description', { payee: w.payeeName })}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        {props.accounts.length === 0
          ? (
              <p className="text-sm text-muted-foreground">
                {t('no_accounts')}
                {' '}
                <Link
                  href={`/dashboard/${props.property.propertySlug}/city-ledger`}
                  className="
                    text-foreground underline underline-offset-4
                    focus-visible:outline-2 focus-visible:outline-offset-2
                    focus-visible:outline-ring
                  "
                >
                  {t('open_city_ledger')}
                </Link>
              </p>
            )
          : (
              <Field id="bill-account" label={t('account')}>
                <select id="bill-account" className={selectClass} value={accountId} onChange={event => setAccountId(event.target.value)}>
                  {props.accounts.map(a => <option key={a.id} value={a.id}>{a.kind === 'ota' ? `${a.name} · ${t('kind_ota')}` : a.name}</option>)}
                </select>
              </Field>
            )}
        {balance > 0n && props.accounts.length > 0 && (
          <div className="rounded-md border px-3 py-2 text-sm">
            <p>
              {t('balance_now')}
              {' '}
              <span className="num font-medium">{owed}</span>
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">{t('move_hint')}</p>
          </div>
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
      <SheetFooter className="gap-2 border-t px-5 py-4">
        {props.accounts.length > 0 && (
          <Button type="button" pending={pending && which === 'link'} disabled={pending || accountId === w.companyAccountId} onClick={() => run('link')}>
            {t('bill_window')}
          </Button>
        )}
        {balance > 0n && props.accounts.length > 0 && (
          <Button type="button" variant="outline" pending={pending && which === 'transfer'} disabled={pending} onClick={() => run('transfer')}>
            {t('move_now', { amount: owed })}
          </Button>
        )}
        {w.companyAccountId && (
          <Button type="button" variant="ghost" pending={pending && which === 'unlink'} disabled={pending} onClick={() => run('unlink')}>
            {t('stop_billing')}
          </Button>
        )}
      </SheetFooter>
    </div>
  );
}
