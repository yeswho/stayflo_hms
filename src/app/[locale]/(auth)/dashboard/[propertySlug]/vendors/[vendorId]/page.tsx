import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageHeader } from '@/components/PageHeader';
import { StatusBadge } from '@/components/StatusBadge';
import { cancelBill, openReceipt, recordBill, recordVendorCredit, recordVendorPayment, requestReceiptUpload, saveVendor } from '@/features/payables/actions';
import { VendorDetail } from '@/features/payables/components/VendorDetail';
import { getVendor } from '@/features/payables/queries';
import { Link } from '@/libs/I18nNavigation';
import { can } from '@/server/rbac';
import { storageConfigured } from '@/server/storage';
import { requireTenantPage } from '@/server/tenant';

type VendorPageProps = { params: Promise<{ locale: string; propertySlug: string; vendorId: string }> };

export async function generateMetadata(props: VendorPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Payables' });

  return { title: t('title') };
}

/** One vendor (Unit 15.1): bills, payments and credit notes. Needs payables.read; each action its own permission. */
export default async function VendorPage(props: VendorPageProps) {
  const { locale, propertySlug, vendorId } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Payables' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'payables.read') || !z.uuid().safeParse(vendorId).success) {
    notFound();
  }
  const detail = await getVendor(ctx, vendorId);
  if (!detail) {
    notFound();
  }
  const manage = can(ctx, 'payables.manage');

  return (
    <>
      <PageHeader
        title={detail.vendor.name}
        description={t('detail_description')}
        actions={!detail.vendor.isActive ? <StatusBadge tone="neutral">{t('inactive')}</StatusBadge> : undefined}
      />
      <Link
        href={`/dashboard/${ctx.propertySlug}/vendors`}
        className="
          text-sm text-muted-foreground underline-offset-4
          hover:text-foreground hover:underline
        "
      >
        {t('back')}
      </Link>
      <div className="mt-4">
        <VendorDetail
          detail={detail}
          businessDate={ctx.businessDate}
          currency={ctx.currency}
          property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
          actions={{
            save: manage ? saveVendor : null,
            record: manage ? recordBill : null,
            pay: can(ctx, 'payables.pay') ? recordVendorPayment : null,
            credit: manage ? recordVendorCredit : null,
            cancel: manage ? cancelBill : null,
          }}
          requestUpload={manage && (await storageConfigured()) ? requestReceiptUpload : null}
          openReceipt={openReceipt}
        />
      </div>
    </>
  );
}
