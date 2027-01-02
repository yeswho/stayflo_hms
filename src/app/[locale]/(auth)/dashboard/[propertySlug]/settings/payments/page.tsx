import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { saveGateway } from '@/features/payments/actions';
import { GatewaySettings } from '@/features/payments/components/GatewaySettings';
import { gatewaysFor } from '@/features/payments/providers';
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
  // Fonepay, Stripe and Razorpay call this property's own URL: each property has its own credentials
  const origin = await publicOrigin();
  const hookUrl = (provider: string) => `${origin}/api/webhooks/${provider}?o=${encodeURIComponent(ctx.orgId)}&p=${ctx.propertyId}`;
  // Only the gateways that take the property's currency (Units 8.1, 12.4)
  const gateways = gatewaysFor(ctx.currency);

  return (
    <>
      <PageHeader help={<PageGuide page="payments" />} title={t('title_bar')} description={t('title_bar_description')} />
      {gateways.length === 0
        ? (
            <section className="max-w-2xl rounded-md border bg-card p-5">
              <h2 className="font-medium">{t('none_title', { currency: ctx.currency })}</h2>
              <p className="mt-1 text-sm text-pretty text-muted-foreground">{t('none_body')}</p>
            </section>
          )
        : (
            <div className="space-y-6">
              {gateways.map(provider => (
                <GatewaySettings
                  key={provider}
                  provider={provider}
                  settings={settings[provider]}
                  property={property}
                  timezone={ctx.timezone}
                  save={saveGateway}
                  notifyUrl={provider === 'fonepay' ? hookUrl('fonepay') : undefined}
                  webhookUrl={provider === 'stripe' || provider === 'razorpay' ? hookUrl(provider) : undefined}
                />
              ))}
            </div>
          )}
    </>
  );
}
