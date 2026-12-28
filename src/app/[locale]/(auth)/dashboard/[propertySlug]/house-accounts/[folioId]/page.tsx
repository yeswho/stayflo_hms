import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageHeader } from '@/components/PageHeader';
import { linkWindow, transferToCityLedger } from '@/features/city-ledger/actions';
import { WindowBilling } from '@/features/city-ledger/components/WindowBilling';
import { getBillingOptions } from '@/features/city-ledger/queries';
import { postCharge, recordPayment, refundPayment, reversePosting, transferPostings } from '@/features/folio/actions';
import { FolioPanel } from '@/features/folio/components/FolioPanel';
import { getFolios, getPostableCharges } from '@/features/folio/queries';
import { issueCreditNote, issueInvoice, printInvoice } from '@/features/invoicing/actions';
import { Invoices } from '@/features/invoicing/components/Invoices';
import { getFolioInvoices } from '@/features/invoicing/queries';
import { checkPaymentIntent, createPaymentIntent, refundViaGateway } from '@/features/payments/actions';
import { getCollectableGateways, getIntents } from '@/features/payments/queries';
import { Link } from '@/libs/I18nNavigation';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type HouseAccountPageProps = { params: Promise<{ locale: string; propertySlug: string; folioId: string }> };

export async function generateMetadata(props: HouseAccountPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'HouseAccounts' });

  return { title: t('title_bar') };
}

/** One house account's folio (Unit 4.2, FR-10.6). Needs folio.read. */
export default async function HouseAccountPage(props: HouseAccountPageProps) {
  const { locale, propertySlug, folioId } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'HouseAccounts' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'folio.read') || !z.uuid().safeParse(folioId).success) {
    notFound();
  }
  const [account] = await getFolios(ctx, { folioId });
  if (!account || account.windowNo !== 1) {
    notFound();
  }
  const canPost = can(ctx, 'folio.post');

  return (
    <>
      <PageHeader title={account.payeeName} description={t('detail_description')} />
      <Link
        href={`/dashboard/${ctx.propertySlug}/house-accounts`}
        className="
          text-sm text-muted-foreground underline-offset-4
          hover:text-foreground hover:underline
        "
      >
        {t('back')}
      </Link>
      <FolioPanel
        windows={[account]}
        gateways={can(ctx, 'payment.collect') ? await getCollectableGateways(ctx) : []}
        intents={await getIntents(ctx, [account.id])}
        charges={canPost ? await getPostableCharges(ctx) : []}
        currency={ctx.currency}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        reservationId={null}
        confirmationNo={null}
        rules={[]}
        can={{ post: canPost, reverse: can(ctx, 'folio.reverse'), transfer: can(ctx, 'folio.transfer'), routing: false, collect: can(ctx, 'payment.collect'), refund: can(ctx, 'payment.refund') }}
        actions={{ post: postCharge, reverse: reversePosting, addWindow: null, transfer: transferPostings, addRule: null, removeRule: null, pay: recordPayment, refund: refundPayment, createIntent: createPaymentIntent, checkIntent: checkPaymentIntent, gatewayRefund: refundViaGateway }}
      />
      {(can(ctx, 'city_ledger.transfer') || can(ctx, 'city_ledger.read')) && (
        <WindowBilling
          options={await getBillingOptions(ctx, [account])}
          currency={ctx.currency}
          property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
          actions={can(ctx, 'city_ledger.transfer') ? { link: linkWindow, transfer: transferToCityLedger } : null}
        />
      )}
      <Invoices
        invoices={await getFolioInvoices(ctx, [account.id])}
        windows={[account]}
        currency={ctx.currency}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        can={{ issue: can(ctx, 'invoice.issue'), creditNote: can(ctx, 'invoice.credit_note') }}
        actions={{ issue: issueInvoice, creditNote: issueCreditNote, print: printInvoice }}
      />
    </>
  );
}
