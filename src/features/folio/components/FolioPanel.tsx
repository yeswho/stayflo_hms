'use client';

import type { FolioWindow, PostableCharge, PostingView, RoutingRuleView } from '../queries';
import type { IntentView } from '@/features/payments';
import type { ActionCall, ActionResult } from '@/server/action';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy, selectClass, textareaClass } from '@/components/form/fieldProps';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useTaxIdKind } from '@/hooks/useTaxIdKind';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { TAX_ID_INPUT } from '@/utils/markets';
import { formatMoney } from '@/utils/money';
import { formatAd } from '@/utils/nepali-date';
import { withTaxIdCheck } from '@/utils/taxIdField';
import { AddWindowInput, PostChargeInput, ReversePostingInput, TransferInput } from '../model';
import { GatewayCollectForm, IntentList } from './GatewayCollect';
import { PaymentForm, RefundForm } from './PaymentForms';
import { RoutingRules } from './RoutingRules';
import { useMethodLabel } from './useMethodLabel';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;
type PropertyRef = { propertySlug: string; propertyId: string };
type Sheetful = { mode: 'post' } | { mode: 'reverse'; posting: PostingView; totalMinor: bigint } | { mode: 'window' } | { mode: 'move'; postings: PostingView[]; totalMinor: bigint } | { mode: 'pay' } | { mode: 'collect'; provider: 'khalti' | 'fonepay' | 'stripe' | 'razorpay' } | { mode: 'refund'; posting: PostingView | null } | null;
type Counterpart = NonNullable<PostingView['counterpart']>;
type Props = {
  windows: FolioWindow[];
  charges: PostableCharge[];
  currency: string;
  property: PropertyRef;
  /** The reservation the windows belong to; null for a house account (no more windows, no routing). */
  reservationId: string | null;
  /** The reservation's confirmation number, to tell its windows from another reservation's. */
  confirmationNo: string | null;
  /** The reservation's routing rules (Unit 4.3). */
  rules: RoutingRuleView[];
  can: { post: boolean; reverse: boolean; transfer: boolean; routing: boolean; collect: boolean; refund: boolean };
  /** Gateways staff can ask a guest to pay through here (Unit 4.5), and this folio's requests. */
  gateways: Array<'khalti' | 'fonepay' | 'stripe' | 'razorpay'>;
  intents: IntentView[];
  actions: {
    post: PropertyAction;
    reverse: PropertyAction;
    addWindow: PropertyAction | null;
    transfer: PropertyAction | null;
    addRule: PropertyAction | null;
    removeRule: PropertyAction | null;
    pay: PropertyAction | null;
    refund: PropertyAction | null;
    createIntent: PropertyAction | null;
    checkIntent: PropertyAction | null;
    gatewayRefund: PropertyAction | null;
  };
};

const check = `
  size-4 accent-primary
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring
`;

/**
 * A reservation's folio windows, or one house account (FR-10.1, FR-10.2, FR-10.5, FR-10.6; Unit 4.2):
 * the lines in posting order, each charge followed by its tax lines, and the balance. Charges are
 * posted and reversed in side sheets; nothing is edited or deleted. Room nights post at night audit.
 * Unit 4.3: ticked charges move to another window or reservation (with their taxes), and routing rules
 * send charges aimed at window 1 to another window. Unit 4.4: payments are taken and refunded in side
 * sheets; each payment line names its method and what has been refunded of it. Unit 4.5: a Khalti link
 * for the guest's phone, the window's waiting requests, and refunds through Khalti. Unit 4.6: a Fonepay QR
 * to scan off the screen, with live status.
 */
export function FolioPanel(props: Props) {
  const t = useTranslations('Folio');
  const taxIdKind = useTaxIdKind();
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const methodLabel = useMethodLabel();
  const [selected, setSelected] = useState(() => props.windows[0]?.id ?? '');
  const [sheet, setSheet] = useState<Sheetful>(null);
  const [key, setKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const current = props.windows.find(w => w.id === selected) ?? props.windows[0];
  const choose = (id: string) => {
    setSelected(id);
    setPicked([]);
  };
  const money = (minor: bigint | string) => formatMoney(BigInt(minor), props.currency, locale);
  const open = (next: NonNullable<Sheetful>) => {
    setKey(crypto.randomUUID());
    setNotice(null);
    setSheet(next);
  };
  const done = (message: string) => {
    setSheet(null);
    setPicked([]);
    setNotice(message);
    router.refresh();
  };
  /** The other side of a move, in words: a window of this reservation, another reservation, or a house account. */
  const where = (cp: Counterpart) => (cp.confirmationNo === null
    ? t('place_house', { payee: cp.payeeName })
    : cp.confirmationNo === props.confirmationNo
      ? t('place_window', { number: cp.windowNo, payee: cp.payeeName })
      : t('place_reservation', { confirmationNo: cp.confirmationNo, number: cp.windowNo }));
  const canAddWindow = props.can.post && props.actions.addWindow && props.reservationId && props.windows.length < 9;

  if (!current) {
    return null;
  }
  const writable = current.status === 'open';
  const totalOf = (posting: PostingView) =>
    current.postings.filter(p => p.parentPostingId === posting.id).reduce((sum, p) => sum + BigInt(p.amountMinor), BigInt(posting.amountMinor));
  const balance = BigInt(current.balanceMinor);
  // A charge that can move: not a tax line, a reversal, a move-out line, or reversed or moved already
  const movable = (p: PostingView) => (p.kind === 'charge' || p.kind === 'adjustment') && !p.parentPostingId && !p.reversesPostingId && !p.reversedBy && !p.movesPostingId && !p.movedBy;
  const canMove = props.can.transfer && Boolean(props.actions.transfer) && writable;
  const pickedPostings = current.postings.filter(p => picked.includes(p.id));
  const pickedTotal = pickedPostings.reduce((sum, p) => sum + totalOf(p), 0n);
  const canCollect = props.can.collect && Boolean(props.actions.pay) && writable;
  const canRefund = props.can.refund && Boolean(props.actions.refund) && writable;
  const canGateway = (provider: 'khalti' | 'fonepay' | 'stripe' | 'razorpay') => props.can.collect && Boolean(props.actions.createIntent) && props.gateways.includes(provider) && writable;
  /** What is left to refund of a payment line. */
  const refundable = (p: PostingView) => (p.kind === 'payment' && p.payment ? -BigInt(p.amountMinor) - BigInt(p.payment.refundedMinor) : 0n);
  const actionColumn = props.can.reverse || canRefund;

  return (
    <section aria-labelledby="folio-heading" className="mt-8 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="folio-heading" className="text-base font-semibold">{t('title')}</h2>
        <div className="flex flex-wrap gap-2">
          {canAddWindow && <Button type="button" size="sm" variant="outline" onClick={() => open({ mode: 'window' })}>{t('add_window')}</Button>}
          {canRefund && balance < 0n && <Button type="button" size="sm" variant="outline" onClick={() => open({ mode: 'refund', posting: null })}>{t('refund_credit_button')}</Button>}
          {canCollect && <Button type="button" size="sm" variant="outline" onClick={() => open({ mode: 'pay' })}>{t('take_payment')}</Button>}
          {canGateway('khalti') && <Button type="button" size="sm" variant="outline" onClick={() => open({ mode: 'collect', provider: 'khalti' })}>{t('collect_khalti')}</Button>}
          {canGateway('fonepay') && <Button type="button" size="sm" variant="outline" onClick={() => open({ mode: 'collect', provider: 'fonepay' })}>{t('collect_fonepay')}</Button>}
          {canGateway('razorpay') && <Button type="button" size="sm" variant="outline" onClick={() => open({ mode: 'collect', provider: 'razorpay' })}>{t('collect_razorpay')}</Button>}
          {canGateway('stripe') && <Button type="button" size="sm" variant="outline" onClick={() => open({ mode: 'collect', provider: 'stripe' })}>{t('collect_stripe')}</Button>}
          {props.can.post && writable && <Button type="button" size="sm" onClick={() => open({ mode: 'post' })}>{t('post_charge')}</Button>}
        </div>
      </div>
      <p role="status" className={notice ? 'text-sm' : 'sr-only'}>{notice}</p>

      {props.windows.length > 1 && (
        <div
          role="tablist"
          aria-label={t('windows')}
          className="flex gap-1 overflow-x-auto border-b"
        >
          {props.windows.map(w => (
            <button
              key={w.id}
              type="button"
              role="tab"
              id={`folio-tab-${w.windowNo}`}
              aria-selected={w.id === current.id}
              aria-controls="folio-window"
              tabIndex={w.id === current.id ? 0 : -1}
              onClick={() => choose(w.id)}
              onKeyDown={(event) => {
                // Arrow keys move between windows (roving focus, the ARIA tabs pattern)
                const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
                if (step) {
                  event.preventDefault();
                  const at = props.windows.findIndex(x => x.id === w.id);
                  const next = props.windows[(at + step + props.windows.length) % props.windows.length]!;
                  choose(next.id);
                  document.getElementById(`folio-tab-${next.windowNo}`)?.focus();
                }
              }}
              className={cn(
                `
                  -mb-px flex shrink-0 items-baseline gap-2 border-b-2
                  border-transparent px-3 py-2 text-sm whitespace-nowrap
                  text-muted-foreground
                  hover:text-foreground
                  focus-visible:outline-2 focus-visible:-outline-offset-2
                  focus-visible:outline-ring
                `,
                w.id === current.id && `
                  border-foreground font-medium text-foreground
                `,
              )}
            >
              <span>{t('window', { number: w.windowNo })}</span>
              <span className="max-w-40 truncate">{w.payeeName}</span>
              <span className="num text-xs">{money(w.balanceMinor)}</span>
            </button>
          ))}
        </div>
      )}

      <div
        id="folio-window"
        role={props.windows.length > 1 ? 'tabpanel' : undefined}
        aria-labelledby={props.windows.length > 1 ? `folio-tab-${current.windowNo}` : undefined}
        className="overflow-hidden rounded-md border bg-card"
      >
        <div className="
          flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b
          px-4 py-3
        "
        >
          <p className="text-sm">
            <span className="font-medium">{current.payeeName}</span>
            {current.payeePan && <span className="ml-2 text-muted-foreground">{t('pan', { pan: current.payeePan, kind: taxIdKind })}</span>}
            {!writable && <span className="ml-2 text-muted-foreground">{current.status === 'settled' ? t('status_settled') : t('status_closed')}</span>}
          </p>
          <p className="text-sm">
            <span className="text-muted-foreground">{balance < 0n ? t('credit') : t('balance')}</span>
            <span className="ml-2 num font-semibold">{money(balance < 0n ? -balance : balance)}</span>
          </p>
        </div>

        {canMove && picked.length > 0 && (
          <div className="
            flex flex-wrap items-center gap-x-3 gap-y-2 border-b bg-accent px-4
            py-2 text-sm
          "
          >
            <span>
              {t('picked', { count: picked.length })}
              <span className="ml-2 num text-muted-foreground">{money(pickedTotal)}</span>
            </span>
            <Button type="button" size="sm" onClick={() => open({ mode: 'move', postings: pickedPostings, totalMinor: pickedTotal })}>{t('move')}</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setPicked([])}>{t('clear')}</Button>
          </div>
        )}
        {current.postings.length === 0
          ? <p className="px-4 py-6 text-sm text-muted-foreground">{t('empty')}</p>
          : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <caption className="sr-only">{t('lines_caption', { number: current.windowNo })}</caption>
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr className="border-b">
                      {canMove && (
                        <th
                          scope="col"
                          className="
                            w-8 py-2 pl-3
                            sm:w-10 sm:pl-4
                          "
                        >
                          <span className="sr-only">{t('col_select')}</span>
                        </th>
                      )}
                      <th
                        scope="col"
                        className="
                          hidden px-4 py-2 font-medium
                          sm:table-cell
                        "
                      >
                        {t('col_date')}
                      </th>
                      <th
                        scope="col"
                        className="
                          px-3 py-2 font-medium
                          sm:px-4
                        "
                      >
                        {t('col_description')}
                      </th>
                      <th
                        scope="col"
                        className="
                          hidden px-4 py-2 text-right font-medium
                          sm:table-cell
                        "
                      >
                        {t('col_quantity')}
                      </th>
                      <th
                        scope="col"
                        className="
                          hidden px-4 py-2 text-right font-medium
                          sm:table-cell
                        "
                      >
                        {t('col_unit')}
                      </th>
                      <th
                        scope="col"
                        className="
                          px-3 py-2 text-right font-medium
                          sm:px-4
                        "
                      >
                        {t('col_amount')}
                      </th>
                      {actionColumn && (
                        <th
                          scope="col"
                          className="
                            hidden px-4 py-2
                            sm:table-cell
                          "
                        >
                          <span className="sr-only">
                            {t('col_actions')}
                          </span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {current.postings.map((p) => {
                      const isTax = p.kind === 'tax';
                      // Taxes and payments have no quantity or unit price of their own
                      const bare = isTax || Boolean(p.payment);
                      const reversible = !isTax && !p.reversesPostingId && !p.reversedBy && !p.movesPostingId && !p.movedBy && (p.kind === 'charge' || p.kind === 'adjustment');
                      return (
                        <tr
                          key={p.id}
                          className={cn(!isTax && `
                            border-t
                            first:border-t-0
                          `, isTax && `text-muted-foreground`)}
                        >
                          {canMove && (
                            <td className="
                              py-1.5 pl-3
                              sm:pl-4
                            "
                            >
                              {movable(p) && (
                                <input
                                  type="checkbox"
                                  className={check}
                                  aria-label={t('select_aria', { description: p.description })}
                                  checked={picked.includes(p.id)}
                                  onChange={event => setPicked(list => (event.target.checked ? [...list, p.id] : list.filter(id => id !== p.id)))}
                                />
                              )}
                            </td>
                          )}
                          <td className="
                            hidden px-4 py-1.5 whitespace-nowrap
                            sm:table-cell
                          "
                          >
                            {!isTax && (
                              <time
                                dateTime={p.businessDate}
                                className="num"
                              >
                                {formatAd(p.businessDate, locale)}
                              </time>
                            )}
                          </td>
                          <td className={cn(`
                            px-3 py-1.5
                            sm:px-4
                          `, isTax && `
                            pl-6
                            sm:pl-8
                          `)}
                          >
                            {p.reversesPostingId && !isTax
                              ? t('reversal_of', { description: p.description })
                              : p.movesPostingId && !isTax && p.counterpart
                                ? t('moved_to', { description: p.description, place: where(p.counterpart) })
                                : p.payment
                                  ? (p.kind === 'refund' ? t('refund_line', { method: methodLabel(p.payment.method) }) : t('payment_line', { method: methodLabel(p.payment.method) }))
                                  : p.kind === 'transfer'
                                    ? t('city_ledger_line', { account: p.description })
                                    : p.description}
                            {p.payment && (p.payment.cardLast4 || p.payment.reference) && (
                              <span className="
                                block text-xs text-muted-foreground
                              "
                              >
                                {p.payment.cardLast4 && <span className="num">{t('card_last4', { last4: p.payment.cardLast4 })}</span>}
                                {p.payment.cardLast4 && p.payment.reference && ' · '}
                                {p.payment.reference}
                              </span>
                            )}
                            {p.payment?.originalAmountMinor && p.payment.originalCurrency && (
                              <span className="
                                block text-xs text-muted-foreground
                              "
                              >
                                {t('paid_foreign', {
                                  amount: formatMoney(BigInt(p.payment.originalAmountMinor), p.payment.originalCurrency, locale),
                                  rate: p.payment.fxRate!.replace(/\.?0+$/, ''),
                                })}
                              </span>
                            )}
                            {p.kind === 'payment' && p.payment && p.payment.refundedMinor !== '0' && (
                              <span className="
                                block text-xs text-muted-foreground
                              "
                              >
                                {t('refunded_so_far', { amount: money(p.payment.refundedMinor) })}
                              </span>
                            )}
                            {!isTax && p.chargeCode && (
                              <>
                                <wbr />
                                <span className="
                                  ml-2 num text-xs text-muted-foreground
                                "
                                >
                                  {p.chargeCode}
                                </span>
                              </>
                            )}
                            {p.movedBy && (
                              <>
                                <wbr />
                                <span className="
                                  ml-2 text-xs text-muted-foreground
                                "
                                >
                                  {t('moved')}
                                </span>
                              </>
                            )}
                            {!isTax && !p.movesPostingId && p.counterpart && (
                              <span className="
                                block text-xs text-muted-foreground
                              "
                              >
                                {t('moved_from', { place: where(p.counterpart) })}
                              </span>
                            )}
                            {p.reversedBy && (
                              <>
                                <wbr />
                                <span className="
                                  ml-2 text-xs text-muted-foreground
                                "
                                >
                                  {t('reversed')}
                                </span>
                              </>
                            )}
                            {p.reason && !isTax && (
                              <span className="
                                block text-xs text-muted-foreground
                              "
                              >
                                {t('reason', { reason: p.reason })}
                              </span>
                            )}
                            {p.source === 'cancellation' && !isTax && !p.reversesPostingId && (
                              <span className="
                                block text-xs text-muted-foreground
                              "
                              >
                                {t('posted_by_cancellation')}
                              </span>
                            )}
                            {p.items && (
                              <ul
                                className="
                                  mt-1 space-y-0.5 text-xs text-muted-foreground
                                "
                                aria-label={t('items_aria', { description: p.description })}
                              >
                                {p.items.map(item => (
                                  <li
                                    key={item.id}
                                    className="flex justify-between gap-4"
                                  >
                                    <span>{t('item_line', { quantity: item.quantity, name: item.name })}</span>
                                    <span className="num whitespace-nowrap">{money(item.amountMinor)}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </td>
                          <td className="
                            hidden px-4 py-1.5 text-right num
                            sm:table-cell
                          "
                          >
                            {bare ? '' : p.quantity}
                          </td>
                          <td className="
                            hidden px-4 py-1.5 text-right num whitespace-nowrap
                            sm:table-cell
                          "
                          >
                            {bare ? '' : money(p.unitAmountMinor)}
                            {!isTax && p.taxInclusive && (
                              <span className="
                                block text-xs text-muted-foreground
                              "
                              >
                                {t('incl_tax')}
                              </span>
                            )}
                          </td>
                          <td className="
                            px-3 py-1.5 text-right num whitespace-nowrap
                            sm:px-4
                          "
                          >
                            {money(p.amountMinor)}
                          </td>
                          {actionColumn && (
                            <td className="
                              hidden px-4 py-1 text-right
                              sm:table-cell
                            "
                            >
                              {reversible && writable && props.can.reverse && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  aria-label={t('reverse_aria', { description: p.description })}
                                  onClick={() => open({ mode: 'reverse', posting: p, totalMinor: totalOf(p) })}
                                >
                                  {t('reverse')}
                                </Button>
                              )}
                              {canRefund && refundable(p) > 0n && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  aria-label={t('refund_aria', { amount: money(-BigInt(p.amountMinor)) })}
                                  onClick={() => open({ mode: 'refund', posting: p })}
                                >
                                  {t('refund')}
                                </Button>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t">
                      {canMove && <td />}
                      <td className="
                        hidden
                        sm:table-cell
                      "
                      />
                      <th
                        scope="row"
                        className="
                          px-3 py-2 text-left font-medium
                          sm:px-4
                        "
                      >
                        {balance < 0n ? t('credit') : t('balance')}
                      </th>
                      <td className="
                        hidden
                        sm:table-cell
                      "
                      />
                      <td className="
                        hidden
                        sm:table-cell
                      "
                      />
                      <td className="
                        px-3 py-2 text-right num font-semibold whitespace-nowrap
                        sm:px-4
                      "
                      >
                        {money(balance < 0n ? -balance : balance)}
                      </td>
                      {actionColumn && (
                        <td className="
                          hidden
                          sm:table-cell
                        "
                        />
                      )}
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
        <IntentList
          intents={props.intents.filter(i => i.folioId === current.id)}
          currency={props.currency}
          property={props.property}
          check={props.can.collect ? props.actions.checkIntent : null}
          onSettled={() => router.refresh()}
        />
      </div>

      {props.reservationId && (
        <RoutingRules
          reservationId={props.reservationId}
          rules={props.rules}
          windows={props.windows}
          charges={props.charges}
          property={props.property}
          can={props.can.routing && Boolean(props.actions.addRule && props.actions.removeRule)}
          addRule={props.actions.addRule}
          removeRule={props.actions.removeRule}
        />
      )}

      <Sheet open={sheet !== null} onOpenChange={value => !value && setSheet(null)}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-md
        "
        >
          {sheet?.mode === 'post' && (
            <PostChargeForm
              {...props}
              window={current}
              submissionKey={key}
              onDone={data => done(data.routed ? t('posted_routed', { total: money(data.totalMinor), number: data.windowNo }) : t('posted', { total: money(data.totalMinor) }))}
            />
          )}
          {sheet?.mode === 'reverse' && (
            <ReverseForm {...props} posting={sheet.posting} total={money(sheet.totalMinor)} submissionKey={key} onDone={() => done(t('reversed_notice', { description: sheet.posting.description }))} />
          )}
          {sheet?.mode === 'move' && props.actions.transfer && (
            <MoveForm
              {...props}
              from={current}
              postings={sheet.postings}
              total={money(sheet.totalMinor)}
              transfer={props.actions.transfer}
              submissionKey={key}
              onDone={count => done(t('moved_notice', { count }))}
            />
          )}
          {sheet?.mode === 'pay' && props.actions.pay && (
            <PaymentForm
              window={current}
              currency={props.currency}
              property={props.property}
              pay={props.actions.pay}
              submissionKey={key}
              onDone={amount => done(t('paid_notice', { amount: money(amount) }))}
            />
          )}
          {sheet?.mode === 'refund' && props.actions.refund && (
            <RefundForm
              window={current}
              posting={sheet.posting}
              currency={props.currency}
              property={props.property}
              refund={props.actions.refund}
              gatewayRefund={props.actions.gatewayRefund}
              submissionKey={key}
              onDone={amount => done(t('refunded_notice', { amount: money(amount) }))}
            />
          )}
          {sheet?.mode === 'collect' && props.actions.createIntent && props.actions.checkIntent && (
            <GatewayCollectForm
              provider={sheet.provider}
              window={current}
              currency={props.currency}
              property={props.property}
              create={props.actions.createIntent}
              check={props.actions.checkIntent}
              submissionKey={key}
              onPaid={amount => done(t('gateway_paid_notice', { provider: t(`method_${sheet.provider}`), amount: money(amount) }))}
            />
          )}
          {sheet?.mode === 'window' && props.reservationId && props.actions.addWindow && (
            <AddWindowForm
              property={props.property}
              reservationId={props.reservationId}
              addWindow={props.actions.addWindow}
              submissionKey={key}
              onDone={(id, number) => {
                setSelected(id);
                done(t('window_added', { number }));
              }}
            />
          )}
        </SheetContent>
      </Sheet>
    </section>
  );
}

type Posted = { totalMinor: string; windowNo: number; routed: boolean };

function PostChargeForm(props: Props & { window: FolioWindow; submissionKey: string; onDone: (posted: Posted) => void }) {
  const t = useTranslations('Folio');
  const [values, setValues] = useState(() => ({ chargeCodeId: props.charges[0]?.id ?? '', quantity: '1', unitPrice: '', taxInclusive: false, description: '' }));
  const code = props.charges.find(c => c.id === values.chargeCodeId);
  const form = useActionForm(
    PostChargeInput,
    input => props.actions.post({ ...props.property, input, idempotencyKey: props.submissionKey }),
    result => props.onDone(result.data as Posted),
    {
      explain: (field, reason) => {
        if (field === 'chargeCodeId') {
          return reason === 'inactive' ? t('error_code_inactive') : t('error_code');
        }
        if (field === 'unitPrice') {
          return t('error_price');
        }
        return field === 'quantity' ? t('error_quantity') : undefined;
      },
      summary: errors => (errors.folioId ? t('error_closed') : undefined),
    },
  );
  const err = form.fieldErrors;
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    form.submit({
      folioId: props.window.id,
      chargeCodeId: values.chargeCodeId,
      quantity: Number.parseInt(values.quantity, 10),
      unitPrice: values.unitPrice,
      taxInclusive: values.taxInclusive && (code?.taxes.length ?? 0) > 0,
      description: values.description,
    });
  };

  return (
    <form onSubmit={submit} noValidate className="flex min-h-full flex-col">
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('post_title')}</SheetTitle>
        <SheetDescription>{t('post_description', { number: props.window.windowNo, payee: props.window.payeeName })}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        {props.charges.length === 0 && (
          <p className="text-sm text-muted-foreground">
            {t('no_charge_codes')}
          </p>
        )}
        <Field
          id="p-code"
          label={t('charge_code')}
          hint={code ? (code.taxes.length > 0 ? t('taxes_hint', { taxes: code.taxes.join(', ') }) : t('no_taxes_hint')) : undefined}
          error={err.chargeCodeId}
        >
          <select
            id="p-code"
            className={selectClass}
            value={values.chargeCodeId}
            onChange={event => setValues(v => ({ ...v, chargeCodeId: event.target.value }))}
            {...describedBy('p-code', err.chargeCodeId, Boolean(code))}
          >
            {props.charges.map(c => <option key={c.id} value={c.id}>{`${c.code} · ${c.name}`}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-[6rem_1fr] gap-3">
          <Field id="p-qty" label={t('quantity')} error={err.quantity}>
            <Input
              id="p-qty"
              type="number"
              inputMode="numeric"
              min={1}
              max={999}
              className="num"
              value={values.quantity}
              onChange={event => setValues(v => ({ ...v, quantity: event.target.value }))}
              {...describedBy('p-qty', err.quantity)}
            />
          </Field>
          <Field id="p-price" label={t('unit_price', { currency: props.currency })} error={err.unitPrice}>
            <Input
              id="p-price"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              className="num"
              value={values.unitPrice}
              onChange={event => setValues(v => ({ ...v, unitPrice: event.target.value }))}
              {...describedBy('p-price', err.unitPrice)}
            />
          </Field>
        </div>
        {code && code.taxes.length > 0 && (
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className={cn('mt-0.5', check)}
              checked={values.taxInclusive}
              onChange={event => setValues(v => ({ ...v, taxInclusive: event.target.checked }))}
            />
            <span>
              {t('tax_inclusive')}
              <span className="block text-xs text-muted-foreground">{t('tax_inclusive_hint')}</span>
            </span>
          </label>
        )}
        <Field id="p-description" label={t('description_label')} hint={code ? t('description_hint', { name: code.name }) : undefined} error={err.description}>
          <Input
            id="p-description"
            maxLength={200}
            value={values.description}
            onChange={event => setValues(v => ({ ...v, description: event.target.value }))}
            {...describedBy('p-description', err.description, Boolean(code))}
          />
        </Field>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending} disabled={props.charges.length === 0}>{form.pending ? t('posting') : t('post')}</Button>
      </SheetFooter>
    </form>
  );
}

function ReverseForm(props: Props & { posting: PostingView; total: string; submissionKey: string; onDone: () => void }) {
  const t = useTranslations('Folio');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const [reason, setReason] = useState('');
  const form = useActionForm(
    ReversePostingInput,
    input => props.actions.reverse({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(),
    {
      explain: field => (field === 'reason' ? t('error_reason') : undefined),
      summary: errors => (errors.postingId?.[0] === 'invoiced' ? t('error_invoiced') : errors.postingId?.[0] === 'reversed' ? t('error_already_reversed') : errors.folioId ? t('error_closed') : undefined),
    },
  );
  const err = form.fieldErrors;

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ postingId: props.posting.id, reason });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('reverse_title')}</SheetTitle>
        <SheetDescription>{t('reverse_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4 text-sm">
        <dl className="divide-y rounded-md border bg-card">
          <div className="grid grid-cols-[7rem_1fr] gap-3 px-4 py-2.5">
            <dt className="text-muted-foreground">{t('col_description')}</dt>
            <dd>{props.posting.description}</dd>
          </div>
          <div className="grid grid-cols-[7rem_1fr] gap-3 px-4 py-2.5">
            <dt className="text-muted-foreground">{t('posted_on')}</dt>
            <dd><time dateTime={props.posting.businessDate} className="num">{formatAd(props.posting.businessDate, locale)}</time></dd>
          </div>
          <div className="grid grid-cols-[7rem_1fr] gap-3 px-4 py-2.5">
            <dt className="text-muted-foreground">{t('with_taxes')}</dt>
            <dd className="num font-medium">{props.total}</dd>
          </div>
        </dl>
        <Field id="r-reason" label={t('reason_label')} hint={t('reason_hint')} error={err.reason}>
          <textarea id="r-reason" className={textareaClass} maxLength={300} value={reason} onChange={event => setReason(event.target.value)} {...describedBy('r-reason', err.reason, true)} />
        </Field>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{form.pending ? t('reversing') : t('confirm_reverse')}</Button>
      </SheetFooter>
    </form>
  );
}

function AddWindowForm(props: { property: PropertyRef; reservationId: string; addWindow: PropertyAction; submissionKey: string; onDone: (id: string, windowNo: number) => void }) {
  const t = useTranslations('Folio');
  const taxIdKind = useTaxIdKind();
  const [values, setValues] = useState({ payeeType: 'company' as 'guest' | 'company', payeeName: '', payeePan: '' });
  const form = useActionForm(
    withTaxIdCheck(AddWindowInput, 'payeePan', taxIdKind),
    input => props.addWindow({ ...props.property, input, idempotencyKey: props.submissionKey }),
    (result) => {
      const data = result.data as { id: string; windowNo: number };
      props.onDone(data.id, data.windowNo);
    },
    {
      explain: field => (field === 'payeePan' ? t('error_pan', { kind: taxIdKind }) : field === 'payeeName' ? t('error_payee') : undefined),
      summary: errors => (errors.reservationId?.[0] === 'windows' ? t('error_windows') : undefined),
    },
  );
  const err = form.fieldErrors;

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ reservationId: props.reservationId, ...values });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('window_title')}</SheetTitle>
        <SheetDescription>{t('window_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4">
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t('payee_type')}</legend>
          <div className="flex gap-4 text-sm">
            {(['company', 'guest'] as const).map(type => (
              <label key={type} className="flex items-center gap-2">
                <input type="radio" name="payeeType" value={type} className={check} checked={values.payeeType === type} onChange={() => setValues(v => ({ ...v, payeeType: type }))} />
                {type === 'company' ? t('payee_company') : t('payee_guest')}
              </label>
            ))}
          </div>
        </fieldset>
        <Field id="w-name" label={t('payee_name')} error={err.payeeName}>
          <Input id="w-name" value={values.payeeName} onChange={event => setValues(v => ({ ...v, payeeName: event.target.value }))} {...describedBy('w-name', err.payeeName)} />
        </Field>
        <Field id="w-pan" label={t('payee_pan', { kind: taxIdKind })} hint={t('payee_pan_hint', { kind: taxIdKind })} error={err.payeePan}>
          <Input
            id="w-pan"
            {...TAX_ID_INPUT[taxIdKind]}
            className="num uppercase"
            value={values.payeePan}
            onChange={event => setValues(v => ({ ...v, payeePan: event.target.value }))}
            {...describedBy('w-pan', err.payeePan, true)}
          />
        </Field>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{form.pending ? t('saving') : t('confirm_window')}</Button>
      </SheetFooter>
    </form>
  );
}

function MoveForm(props: Props & { from: FolioWindow; postings: PostingView[]; total: string; transfer: PropertyAction; submissionKey: string; onDone: (count: number) => void }) {
  const t = useTranslations('Folio');
  const others = props.windows.filter(w => w.id !== props.from.id && w.status === 'open');
  const [target, setTarget] = useState<string>(() => others[0]?.id ?? 'other');
  const [other, setOther] = useState({ confirmationNo: '', windowNo: '1' });
  const form = useActionForm(
    TransferInput,
    input => props.transfer({ ...props.property, input, idempotencyKey: props.submissionKey }),
    () => props.onDone(props.postings.length),
    {
      explain: field => (field.startsWith('to') ? t('error_target') : undefined),
      summary: errors => (errors.to ? t('error_target') : errors.postingIds?.[0] === 'invoiced' ? t('error_invoiced') : errors.postingIds?.[0] === 'same_folio' ? t('error_same_window') : errors.postingIds ? t('error_moved') : errors.folioId ? t('error_closed') : undefined),
    },
  );
  const err = form.fieldErrors;

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({
          postingIds: props.postings.map(p => p.id),
          to: target === 'other' ? { confirmationNo: other.confirmationNo, windowNo: Number.parseInt(other.windowNo, 10) } : { folioId: target },
        });
      }}
    >
      <SheetHeader className="px-5 pt-5">
        <SheetTitle>{t('move_title')}</SheetTitle>
        <SheetDescription>{t('move_description')}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 space-y-4 px-5 py-4 text-sm">
        <div className="rounded-md border bg-card">
          <ul className="divide-y">
            {props.postings.map(p => (
              <li key={p.id} className="flex justify-between gap-3 px-4 py-2">
                <span>{p.description}</span>
                <span className="num text-muted-foreground">{p.chargeCode}</span>
              </li>
            ))}
          </ul>
          <p className="
            flex justify-between gap-3 border-t px-4 py-2 font-medium
          "
          >
            <span>{t('with_taxes')}</span>
            <span className="num">{props.total}</span>
          </p>
        </div>
        <fieldset className="space-y-2">
          <legend className="font-medium">{t('move_to')}</legend>
          {others.map(w => (
            <label key={w.id} className="flex items-center gap-2">
              <input type="radio" name="target" className={check} checked={target === w.id} onChange={() => setTarget(w.id)} />
              <span>{t('window', { number: w.windowNo })}</span>
              <span className="text-muted-foreground">{w.payeeName}</span>
            </label>
          ))}
          <label className="flex items-center gap-2">
            <input type="radio" name="target" className={check} checked={target === 'other'} onChange={() => setTarget('other')} />
            {t('move_other')}
          </label>
          {target === 'other' && (
            <div className="grid grid-cols-[1fr_6rem] gap-3 pl-6">
              <Field id="m-confirmation" label={t('confirmation_no')} hint={t('confirmation_no_hint')} error={err['to.confirmationNo'] ?? err.to}>
                <Input
                  id="m-confirmation"
                  className="num uppercase"
                  autoComplete="off"
                  value={other.confirmationNo}
                  onChange={event => setOther(v => ({ ...v, confirmationNo: event.target.value }))}
                  {...describedBy('m-confirmation', err['to.confirmationNo'] ?? err.to, true)}
                />
              </Field>
              <Field id="m-window" label={t('window_no')}>
                <select id="m-window" className={cn(selectClass, 'num')} value={other.windowNo} onChange={event => setOther(v => ({ ...v, windowNo: event.target.value }))}>
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => <option key={n} value={n}>{n}</option>)}
                </select>
              </Field>
            </div>
          )}
        </fieldset>
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{form.pending ? t('moving') : t('confirm_move', { count: props.postings.length })}</Button>
      </SheetFooter>
    </form>
  );
}
