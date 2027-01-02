import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { getPropertySettings } from '@/features/tenancy/queries';
import { addWebsiteDomain, addWebsitePhoto, checkWebsiteDomain, publishWebsite, removeWebsiteDomain, removeWebsitePhoto, requestWebsitePhotoUpload, saveWebsite, setWebsiteAddress, setWebsiteBooking, unpublishWebsite } from '@/features/website/actions';
import { WebsiteEditor } from '@/features/website/components/WebsiteEditor';
import { emptyContent } from '@/features/website/content';
import { getWebsiteEditor } from '@/features/website/queries';
import { hhmm, siteAddress } from '@/features/website/site';
import { Env } from '@/libs/Env';
import { domainHosting } from '@/libs/SiteHostConfig';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';
import { getI18nPath } from '@/utils/Helpers';

type WebsitePageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: WebsitePageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'WebsiteEditor' });

  return { title: t('title') };
}

/** Settings → Website (Units 10.1–10.4, FR-22.1–FR-22.4): the hotel's direct booking site, built from a template. GM or org admin. */
export default async function WebsiteSettingsPage(props: WebsitePageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'WebsiteEditor' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'property.settings.manage')) {
    notFound();
  }
  const view = await getWebsiteEditor(ctx);
  const settings = await getPropertySettings(ctx);
  const preview = getI18nPath(`/site-preview/${ctx.propertySlug}`, locale);
  const language = locale === 'ne' ? 'ne' : 'en';

  return (
    <>
      <PageHeader help={<PageGuide page="website" />} title={t('title')} description={t('description')} />
      <WebsiteEditor
        view={view}
        property={{
          propertySlug: ctx.propertySlug,
          propertyId: ctx.propertyId,
          name: ctx.propertyName,
          timezone: ctx.timezone,
          checkinTime: hhmm(settings.checkinTime),
          checkoutTime: hhmm(settings.checkoutTime),
          // The property's own address, as the site shows it when the contact section gives none
          address: siteAddress(emptyContent(), settings.address, language),
        }}
        links={{
          preview,
          published: `${preview}?view=published`,
          rooms: `/dashboard/${ctx.propertySlug}/settings/rooms`,
          settings: `/dashboard/${ctx.propertySlug}/settings`,
          gateways: `/dashboard/${ctx.propertySlug}/settings/payments`,
          photoBase: `/site-preview/${ctx.propertySlug}/photo`,
        }}
        siteDomain={Env.SITE_DOMAIN ?? null}
        domainsAvailable={domainHosting() !== null}
        calls={{
          save: saveWebsite,
          setAddress: setWebsiteAddress,
          setBooking: setWebsiteBooking,
          publish: publishWebsite,
          unpublish: unpublishWebsite,
          addPhoto: addWebsitePhoto,
          removePhoto: removeWebsitePhoto,
          requestUpload: requestWebsitePhotoUpload,
          domain: { add: addWebsiteDomain, check: checkWebsiteDomain, remove: removeWebsiteDomain },
        }}
      />
    </>
  );
}
