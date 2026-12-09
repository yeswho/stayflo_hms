import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { TitleBar } from '@/features/dashboard/TitleBar';
import { saveGateway } from '@/features/payments/actions';
import { GatewaySettings } from '@/features/payments/components/GatewaySettings';
import { getGatewaySettings } from '@/features/payments/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type PaymentsPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: PaymentsPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Gateways' });

  return { title: t('title_bar') };
}

/** Online payment gateways for this property (FR-11.5, Unit 4.5): payment_provider.manage. */
export default async function PaymentsSettingsPage(props: PaymentsPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Gateways' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'payment_provider.manage')) {
    notFound();
  }
  const settings = await getGatewaySettings(ctx);

  return (
    <>
      <TitleBar title={t('title_bar')} description={t('title_bar_description')} />
      <GatewaySettings khalti={settings.khalti} property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }} save={saveGateway} />
    </>
  );
}
