import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { OrgDetail } from '@/features/platform/components/OrgDetail';
import { changeOrganizationSubscription, extendOrganizationTrial, impersonateMember, reactivateOrganization, resyncOrganization, suspendOrganization } from '@/features/platform/tenantActions';
import { organizationDetail } from '@/features/platform/tenantQueries';
import { platformCan, requirePlatform } from '@/server/platform';

type Props = { params: Promise<{ locale: string; orgId: string }> };

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { locale } = await props.params;
  return { title: (await getTranslations({ locale, namespace: 'AdminOrgs' }))('title') };
}

/** One hotel group: plan, properties, members, errors, audit; superadmin changes it, support may sign in as a member. */
export default async function OrganizationPage(props: Props) {
  const { locale, orgId } = await props.params;
  setRequestLocale(locale);
  const ctx = await requirePlatform('platform.tenant.read');
  const org = await organizationDetail(ctx, decodeURIComponent(orgId));
  if (!org) {
    notFound();
  }
  const manage = platformCan(ctx, 'platform.tenant.manage');
  return (
    <OrgDetail
      org={org}
      actions={manage ? { suspend: suspendOrganization, reactivate: reactivateOrganization, resync: resyncOrganization } : null}
      subscriptionActions={manage ? { change: changeOrganizationSubscription, extend: extendOrganizationTrial } : null}
      impersonate={platformCan(ctx, 'platform.tenant.impersonate') ? impersonateMember : null}
    />
  );
}
