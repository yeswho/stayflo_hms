'use client';

import type { HouseAccountRow } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useTaxIdKind } from '@/hooks/useTaxIdKind';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { TAX_ID_INPUT } from '@/utils/markets';
import { formatMoney } from '@/utils/money';
import { withTaxIdCheck } from '@/utils/taxIdField';
import { CreateHouseAccountInput } from '../model';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;

/**
 * House accounts (FR-10.6, Unit 4.2): folios without a reservation, for walk-in sales such as a lunch
 * or a laundry for someone not staying. A list with balances; each opens its folio.
 */
export function HouseAccounts(props: {
  accounts: HouseAccountRow[];
  currency: string;
  property: { propertySlug: string; propertyId: string };
  can: { create: boolean };
  create: PropertyAction;
}) {
  const t = useTranslations('HouseAccounts');
  const taxIdKind = useTaxIdKind();
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const base = `/dashboard/${props.property.propertySlug}/house-accounts`;
  const statusWord = { open: t('status_open'), settled: t('status_settled'), closed: t('status_closed') };

  return (
    <div className="space-y-3">
      {props.can.create && (
        <div className="flex justify-end">
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setKey(crypto.randomUUID());
              setOpen(true);
            }}
          >
            {t('new')}
          </Button>
        </div>
      )}
      {props.accounts.length === 0
        ? (
            <p className="
              rounded-md border bg-card px-4 py-6 text-sm text-muted-foreground
            "
            >
              {t('empty')}
            </p>
          )
        : (
            <div className="overflow-x-auto rounded-md border bg-card">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('caption')}</caption>
                <thead className="text-left text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th scope="col" className="px-4 py-2 font-medium">{t('col_payee')}</th>
                    <th scope="col" className="px-4 py-2 font-medium">{t('col_pan', { kind: taxIdKind })}</th>
                    <th scope="col" className="px-4 py-2 font-medium">{t('col_status')}</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">{t('col_balance')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {props.accounts.map(a => (
                    <tr key={a.id} className="hover:bg-accent">
                      <td className="px-4 py-2">
                        <Link
                          href={`${base}/${a.id}`}
                          className="
                            font-medium underline-offset-4
                            hover:underline
                            focus-visible:outline-2
                            focus-visible:outline-offset-2
                            focus-visible:outline-ring
                          "
                        >
                          {a.payeeName}
                        </Link>
                      </td>
                      <td className="px-4 py-2 num text-muted-foreground">{a.payeePan ?? '—'}</td>
                      <td className="px-4 py-2 text-muted-foreground">{statusWord[a.status]}</td>
                      <td className="px-4 py-2 text-right num">{formatMoney(BigInt(a.balanceMinor), props.currency, locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {open && (
            <CreateForm
              {...props}
              submissionKey={key}
              onDone={(id) => {
                setOpen(false);
                router.push(`${base}/${id}`);
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function CreateForm(props: { property: { propertySlug: string; propertyId: string }; create: PropertyAction; submissionKey: string; onDone: (id: string) => void }) {
  const t = useTranslations('HouseAccounts');
  const taxIdKind = useTaxIdKind();
  const [values, setValues] = useState({ payeeName: '', payeePan: '' });
  const form = useActionForm(
    withTaxIdCheck(CreateHouseAccountInput, 'payeePan', taxIdKind),
    input => props.create({ ...props.property, input, idempotencyKey: props.submissionKey }),
    result => props.onDone((result.data as { id: string }).id),
    { explain: field => (field === 'payeePan' ? t('error_pan', { kind: taxIdKind }) : field === 'payeeName' ? t('error_payee') : undefined) },
  );
  const err = form.fieldErrors;

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit(values);
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('new_title')}</SheetTitle>
        <SheetDescription>{t('new_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        <Field id="h-name" label={t('payee_name')} hint={t('payee_name_hint')} error={err.payeeName}>
          <Input id="h-name" value={values.payeeName} onChange={event => setValues(v => ({ ...v, payeeName: event.target.value }))} {...describedBy('h-name', err.payeeName, true)} />
        </Field>
        <Field id="h-pan" label={t('payee_pan', { kind: taxIdKind })} hint={t('payee_pan_hint', { kind: taxIdKind })} error={err.payeePan}>
          <Input
            id="h-pan"
            {...TAX_ID_INPUT[taxIdKind]}
            className="num uppercase"
            value={values.payeePan}
            onChange={event => setValues(v => ({ ...v, payeePan: event.target.value }))}
            {...describedBy('h-pan', err.payeePan, true)}
          />
        </Field>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{form.pending ? t('saving') : t('create')}</Button>
      </SheetFooter>
    </form>
  );
}
