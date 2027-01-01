'use client';

import type { BillFormOptions, VendorRow } from '../queries';
import type { RequestReceiptUpload } from './ExpenseForm';
import type { ActionCall, ActionResult } from '@/server/action';
import { Truck } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { StatStrip } from '@/components/StatStrip';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import { useTaxIdKind } from '@/hooks/useTaxIdKind';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { formatMoney } from '@/utils/money';
import { formatCount } from '@/utils/nepali-date';
import { BillForm } from './BillForm';
import { VendorForm } from './VendorForm';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
export type AgingView = Record<'days_0_30' | 'days_31_60' | 'days_61_90' | 'days_90_plus' | 'total', string>;

/** What the hotel owes, then by age (31–90 days as one cell), with what is overdue under the total. */
export function OwedStrip(props: { aging: AgingView; overdueMinor: string; currency: string; label: string }) {
  const t = useTranslations('Payables');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const money = (minor: bigint) => formatMoney(minor, props.currency, locale);
  const overdue = BigInt(props.overdueMinor);

  return (
    <StatStrip
      label={props.label}
      stats={[
        {
          label: t('owed'),
          value: money(BigInt(props.aging.total)),
          hint: overdue > 0n ? <span className="text-signal-danger">{t('overdue_amount', { amount: money(overdue) })}</span> : t('none_overdue'),
        },
        { label: t('days_0_30'), value: money(BigInt(props.aging.days_0_30)) },
        { label: t('days_31_90'), value: money(BigInt(props.aging.days_31_60) + BigInt(props.aging.days_61_90)) },
        { label: t('days_90_plus'), value: money(BigInt(props.aging.days_90_plus)) },
      ]}
    />
  );
}

type Sheetful = { mode: 'vendor' } | { mode: 'bill' } | null;

/**
 * Vendors (Unit 15.1, FR-28.1): everyone the hotel buys from, what each is owed and how much is overdue,
 * with the hotel's ageing on top. A row opens the vendor; new vendors and bills are made in side sheets.
 */
export function Vendors(props: {
  vendors: VendorRow[];
  aging: AgingView;
  options: BillFormOptions;
  businessDate: string;
  currency: string;
  property: { propertySlug: string; propertyId: string };
  /** Each null without payables.manage. */
  save: PropertyAction | null;
  record: PropertyAction | null;
  requestUpload?: RequestReceiptUpload | null;
}) {
  const t = useTranslations('Payables');
  const taxIdKind = useTaxIdKind();
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [sheet, setSheet] = useState<Sheetful>(null);
  const [key, setKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const base = `/dashboard/${props.property.propertySlug}/vendors`;
  const money = (minor: string) => formatMoney(BigInt(minor), props.currency, locale);
  const overdue = props.vendors.reduce((sum, v) => sum + BigInt(v.overdueMinor), 0n).toString();
  const anyActive = props.vendors.some(v => v.isActive);
  const open = (mode: NonNullable<Sheetful>['mode']) => {
    setKey(crypto.randomUUID());
    setNotice(null);
    setSheet({ mode });
  };
  const newVendor = props.save && <Button type="button" size="sm" onClick={() => open('vendor')}>{t('new_vendor')}</Button>;

  return (
    <div className="space-y-4">
      {props.vendors.length > 0 && <OwedStrip aging={props.aging} overdueMinor={overdue} currency={props.currency} label={t('aging_label')} />}
      {props.vendors.length > 0 && (props.save || props.record) && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {notice && (
            <p
              role="status"
              className="mr-auto text-sm text-muted-foreground"
            >
              {notice}
            </p>
          )}
          {props.record && anyActive && <Button type="button" size="sm" onClick={() => open('bill')}>{t('record_bill')}</Button>}
          {props.save && <Button type="button" size="sm" variant="outline" onClick={() => open('vendor')}>{t('new_vendor')}</Button>}
        </div>
      )}
      {props.vendors.length === 0
        ? <EmptyState icon={Truck} title={t('empty_title')} description={t('empty_body')} action={newVendor} />
        : (
            <div className="overflow-x-auto rounded-md border bg-card">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('caption')}</caption>
                <thead className="text-left text-xs text-muted-foreground">
                  <tr className="border-b">
                    <th scope="col" className="px-4 py-2 font-medium">{t('col_vendor')}</th>
                    <th
                      scope="col"
                      className="
                        hidden px-4 py-2 font-medium
                        md:table-cell
                      "
                    >
                      {t('tax_id', { kind: taxIdKind })}
                    </th>
                    <th
                      scope="col"
                      className="
                        hidden px-4 py-2 font-medium
                        lg:table-cell
                      "
                    >
                      {t('terms')}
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
                  {props.vendors.map(v => (
                    <tr
                      key={v.id}
                      className={v.isActive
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
                            href={`${base}/${v.id}`}
                            className="
                              font-medium underline-offset-4
                              hover:underline
                              focus-visible:outline-2
                              focus-visible:outline-offset-2
                              focus-visible:outline-ring
                            "
                          >
                            {v.name}
                          </Link>
                          {v.vatRegistered && <StatusBadge tone="neutral">{t('vat_badge')}</StatusBadge>}
                          {!v.isActive && <StatusBadge tone="neutral">{t('inactive')}</StatusBadge>}
                        </span>
                        {v.overdueMinor !== '0' && (
                          <span className="
                            block text-xs text-signal-danger
                            sm:hidden
                          "
                          >
                            {t('overdue_amount', { amount: money(v.overdueMinor) })}
                          </span>
                        )}
                      </td>
                      <td className="
                        hidden px-4 py-2 num text-muted-foreground
                        md:table-cell
                      "
                      >
                        {v.taxId ?? '—'}
                      </td>
                      <td className="
                        hidden px-4 py-2 text-muted-foreground
                        lg:table-cell
                      "
                      >
                        {t('terms_days', { count: v.paymentTermsDays, days: formatCount(v.paymentTermsDays, locale) })}
                      </td>
                      <td className={`
                        hidden px-4 py-2 text-right num
                        sm:table-cell
                        ${v.overdueMinor === '0'
                      ? 'text-muted-foreground'
                      : `text-signal-danger`}
                      `}
                      >
                        {v.overdueMinor === '0' ? '—' : money(v.overdueMinor)}
                      </td>
                      <td className="px-4 py-2 text-right num">{money(v.balanceMinor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

      <Sheet open={sheet !== null} onOpenChange={next => !next && setSheet(null)}>
        <SheetContent className={sheet?.mode === 'bill'
          ? `
            w-full gap-0 overflow-y-auto
            sm:max-w-lg
          `
          : `
            w-full gap-0 overflow-y-auto
            sm:max-w-md
          `}
        >
          {sheet?.mode === 'vendor' && props.save && (
            <VendorForm
              vendor={null}
              accounts={props.options.accounts}
              property={props.property}
              save={props.save}
              submissionKey={key}
              onDone={(id) => {
                setSheet(null);
                router.push(`${base}/${id}`);
              }}
            />
          )}
          {sheet?.mode === 'bill' && props.record && (
            <BillForm
              vendors={props.vendors}
              vendorId={null}
              options={props.options}
              businessDate={props.businessDate}
              currency={props.currency}
              property={props.property}
              record={props.record}
              requestUpload={props.requestUpload}
              submissionKey={key}
              onDone={(total) => {
                setSheet(null);
                setNotice(t('bill_recorded', { amount: money(total) }));
                router.refresh();
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
