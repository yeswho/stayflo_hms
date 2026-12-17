import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/PageHeader';
import { saveGateway } from '@/features/payments/actions';
import { GatewaySettings } from '@/features/payments/components/GatewaySettings';
import { getGatewaySettings } from '@/features/payments/queries';
import { publicOrigin } from '@/server/origin';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type PaymentsPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: PaymentsPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Gateways' });

  return { title: t('title_bar') };
}

/** Online payment gateways for this property (FR-11.5, Units 4.5–4.6): payment_provider.manage. */
export default async function PaymentsSettingsPage(props: PaymentsPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Gateways' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'payment_provider.manage')) {
    notFound();
  }
  const settings = await getGatewaySettings(ctx);
  const property = { propertySlug: ctx.propertySlug, propertyId: ctx.propertyId };
  // Fonepay notifies this property's own URL: each property has its own merchant credentials
  const notifyUrl = `${await publicOrigin()}/api/webhooks/fonepay?o=${encodeURIComponent(ctx.orgId)}&p=${ctx.propertyId}`;

  return (
    <>
      <PageHeader title={t('title_bar')} description={t('title_bar_description')} />
      <div className="space-y-6">
        <GatewaySettings provider="khalti" settings={settings.khalti} property={property} timezone={ctx.timezone} save={saveGateway} />
        <GatewaySettings provider="fonepay" settings={settings.fonepay} property={property} timezone={ctx.timezone} save={saveGateway} notifyUrl={notifyUrl} />
      </div>
    </>
  );
}
