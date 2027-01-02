import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { recordBill, requestReceiptUpload, saveVendor } from '@/features/payables/actions';
import { Vendors } from '@/features/payables/components/Vendors';
import { getVendors } from '@/features/payables/queries';
import { can } from '@/server/rbac';
import { storageConfigured } from '@/server/storage';
import { requireTenantPage } from '@/server/tenant';

type VendorsPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: VendorsPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Payables' });

  return { title: t('title') };
}

/** Vendors and what the hotel owes them (Unit 15.1, FR-28.1). Needs payables.read; vendors and bills need payables.manage. */
export default async function VendorsPage(props: VendorsPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Payables' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'payables.read')) {
    notFound();
  }
  const { vendors, aging, options } = await getVendors(ctx);
  const manage = can(ctx, 'payables.manage');

  return (
    <>
      <PageHeader help={<PageGuide page="vendors" />} title={t('title')} description={t('title_description')} />
      <Vendors
        vendors={vendors}
        aging={aging}
        options={options}
        businessDate={ctx.businessDate}
        currency={ctx.currency}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        save={manage ? saveVendor : null}
        record={manage ? recordBill : null}
        requestUpload={manage && (await storageConfigured()) ? requestReceiptUpload : null}
      />
    </>
  );
}
