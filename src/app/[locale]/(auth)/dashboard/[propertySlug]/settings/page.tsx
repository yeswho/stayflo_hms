import type { Metadata } from 'next';
import type { PropertyFormValues } from '@/features/tenancy/components/propertyFormValues';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { updatePropertySettings } from '@/features/tenancy/actions';
import { PropertySettingsForm } from '@/features/tenancy/components/PropertySettingsForm';
import { getPropertySettings } from '@/features/tenancy/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type SettingsPageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
};

export async function generateMetadata(props: SettingsPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'PropertySettingsPage' });

  return { title: t('title_bar') };
}

export default async function PropertySettingsPage(props: SettingsPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'PropertySettingsPage' });
  const ctx = await requireTenantPage(propertySlug);
  const settings = await getPropertySettings(ctx);
  // Everyone with access may read the settings; only GMs and org admins may change them
  const canEdit = can(ctx, 'property.settings.manage');

  const initial: PropertyFormValues = {
    name: settings.name,
    slug: settings.slug,
    country: settings.country,
    currency: settings.currency,
    timezone: settings.timezone,
    fiscalCalendar: settings.fiscalCalendar,
    checkinTime: settings.checkinTime.slice(0, 5),
    checkoutTime: settings.checkoutTime.slice(0, 5),
    nightAuditTime: settings.nightAuditTime?.slice(0, 5) ?? '',
    taxId: settings.taxId ?? '',
    address: {
      line1: settings.address.line1 ?? '',
      city: settings.address.city ?? '',
      district: settings.address.district ?? '',
      province: settings.address.province ?? '',
      postalCode: settings.address.postalCode ?? '',
    },
  };

  return (
    <>
      <PageHeader help={<PageGuide page="propertySettings" />} title={t('title_bar')} description={canEdit ? t('title_bar_description') : t('read_only_description')} />
      <PropertySettingsForm
        propertySlug={ctx.propertySlug}
        propertyId={ctx.propertyId}
        initial={initial}
        readOnly={!canEdit}
        updatePropertySettings={updatePropertySettings}
      />
    </>
  );
}
