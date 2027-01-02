import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { PageMessage } from '@/features/dashboard/PageMessage';
import { requestLogoUpload, updateBranding } from '@/features/tenancy/actions';
import { BrandingForm } from '@/features/tenancy/components/BrandingForm';
import { getBranding, getBrandingSettings } from '@/features/tenancy/queries';
import { can } from '@/server/rbac';
import { requireOrgContext } from '@/server/tenant';

type BrandingPageProps = {
  params: Promise<{ locale: string }>;
};

export async function generateMetadata(props: BrandingPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'BrandingPage' });

  return { title: t('title') };
}

/** The group's branding (Unit 7.4): logo, colour and invoice footer. Org admins only (`org.branding.manage`). */
export default async function BrandingPage(props: BrandingPageProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'BrandingPage' });
  const ctx = await requireOrgContext();

  const titleBar = <PageHeader help={<PageGuide page="branding" />} title={t('title')} description={t('description')} />;

  if (!can(ctx, 'org.branding.manage')) {
    return (
      <>
        {titleBar}
        <PageMessage
          icon={(
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" strokeLinecap="round" strokeLinejoin="round">
              <path d="M0 0h24v24H0z" stroke="none" />
              <path d="M5 13a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM8 11V7a4 4 0 1 1 8 0v4" />
            </svg>
          )}
          title={t('no_access_title')}
          description={t('no_access_description')}
          button={null}
        />
      </>
    );
  }

  const [settings, { orgName }] = await Promise.all([getBrandingSettings(ctx), getBranding(ctx)]);
  return (
    <>
      {titleBar}
      <BrandingForm orgName={orgName ?? ''} branding={settings} calls={{ requestUpload: requestLogoUpload, save: updateBranding }} />
    </>
  );
}
