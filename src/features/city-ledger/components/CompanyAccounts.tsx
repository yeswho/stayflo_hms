'use client';

import type { CompanyAccountRow } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { Building2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { StatStrip } from '@/components/StatStrip';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { formatMoney } from '@/utils/money';
import { formatCount } from '@/utils/nepali-date';
import { AccountForm } from './AccountForm';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
export type AgingView = Record<'days_0_30' | 'days_31_60' | 'days_61_90' | 'days_90_plus' | 'total', string>;

/** The headline figures of what is owed: the total, then by age (31–90 days as one cell). */
export function AgingStrip(props: { aging: AgingView; overdueMinor: string; currency: string; label: string }) {
  const t = useTranslations('CityLedger');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const money = (minor: bigint) => formatMoney(minor, props.currency, locale);
  const overdue = BigInt(props.overdueMinor);

  return (
    <StatStrip
      label={props.label}
      stats={[
        { label: t('owed'), value: money(BigInt(props.aging.total)), hint: overdue > 0n
          ? (
              <span className="text-signal-danger">
                {t('overdue_amount', { amount: money(overdue) })}
              </span>
            )
          : t('none_overdue') },
        { label: t('days_0_30'), value: money(BigInt(props.aging.days_0_30)) },
        { label: t('days_31_90'), value: money(BigInt(props.aging.days_31_60) + BigInt(props.aging.days_61_90)) },
        { label: t('days_90_plus'), value: money(BigInt(props.aging.days_90_plus)) },
      ]}
    />
  );
}

/**
 * The city ledger (Unit 11.3): every company and OTA account, what each owes and how much is overdue, with
 * the property's aging on top. Each row opens the account; new accounts are made in a side sheet.
 */
export function CompanyAccounts(props: {
  accounts: CompanyAccountRow[];
  aging: AgingView;
  currency: string;
  property: { propertySlug: string; propertyId: string };
  /** Null without city_ledger.manage. */
  save: PropertyAction | null;
}) {
  const t = useTranslations('CityLedger');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState('');
  const base = `/dashboard/${props.property.propertySlug}/city-ledger`;
  const money = (minor: string) => formatMoney(BigInt(minor), props.currency, locale);
  const overdue = props.accounts.reduce((sum, a) => sum + BigInt(a.overdueMinor), 0n).toString();
  const create = () => {
    setKey(crypto.randomUUID());
    setOpen(true);
  };

  return (
    <div className="space-y-4">
      {props.accounts.length > 0 && <AgingStrip aging={props.aging} overdueMinor={overdue} currency={props.currency} label={t('aging_label')} />}
      {props.save && props.accounts.length > 0 && (
        <div className="flex justify-end">
          <Button type="button" size="sm" onClick={create}>{t('new')}</Button>
        </div>
      )}
      {props.accounts.length === 0
        ? (
            <EmptyState
              icon={Building2}
              title={t('empty_title')}
              description={t('empty_body')}
              action={props.save && <Button type="button" size="sm" onClick={create}>{t('new')}</Button>}
            />
          )
        : (
            <div className="overflow-x-auto rounded-md border bg-card">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('caption')}</caption>
                <thead className="text-left text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th scope="col" className="px-4 py-2 font-medium">{t('col_account')}</th>
                    <th
                      scope="col"
                      className="
                        hidden px-4 py-2 font-medium
                        md:table-cell
                      "
                    >
                      {t('col_terms')}
                    </th>
                    <th
                      scope="col"
                      className="
                        hidden px-4 py-2 text-right font-medium
                        lg:table-cell
                      "
                    >
                      {t('col_limit')}
                    </th>
                    <th
                      scope="col"
                      className="
                        hidden px-4 py-2 text-right font-medium
                        sm:table-cell
                      "
                    >
                      {t('col_overdue')}
                    </th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">{t('col_owed')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {props.accounts.map(a => (
                    <tr
                      key={a.id}
                      className={a.isActive
                        ? 'hover:bg-accent'
                        : `
                          text-muted-foreground
                          hover:bg-accent
                        `}
                    >
                      <td className="px-4 py-2">
                        <span className="
                          flex flex-wrap items-center gap-x-2 gap-y-1
                        "
                        >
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
                            {a.name}
                          </Link>
                          {a.kind === 'ota' && <StatusBadge tone="info">{t('kind_ota')}</StatusBadge>}
                          {!a.isActive && <StatusBadge tone="neutral">{t('inactive')}</StatusBadge>}
                        </span>
                        {a.overdueMinor !== '0' && (
                          <span className="
                            block text-xs text-signal-danger
                            sm:hidden
                          "
                          >
                            {t('overdue_amount', { amount: money(a.overdueMinor) })}
                          </span>
                        )}
                      </td>
                      <td className="
                        hidden px-4 py-2 text-muted-foreground
                        md:table-cell
                      "
                      >
                        {t('terms_days', { count: a.paymentTermsDays, days: formatCount(a.paymentTermsDays, locale) })}
                      </td>
                      <td className="
                        hidden px-4 py-2 text-right num text-muted-foreground
                        lg:table-cell
                      "
                      >
                        {a.creditLimitMinor === null ? t('no_limit') : money(a.creditLimitMinor)}
                      </td>
                      <td className={`
                        hidden px-4 py-2 text-right num
                        sm:table-cell
                        ${a.overdueMinor === '0'
                      ? 'text-muted-foreground'
                      : `text-signal-danger`}
                      `}
                      >
                        {a.overdueMinor === '0' ? '—' : money(a.overdueMinor)}
                      </td>
                      <td className="px-4 py-2 text-right num">{money(a.balanceMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

      {props.save && (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent className="
            w-full gap-0 overflow-y-auto
            sm:max-w-md
          "
          >
            {open && (
              <AccountForm
                account={null}
                currency={props.currency}
                property={props.property}
                save={props.save}
                submissionKey={key}
                onDone={(id) => {
                  setOpen(false);
                  router.push(`${base}/${id}`);
                }}
              />
            )}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
