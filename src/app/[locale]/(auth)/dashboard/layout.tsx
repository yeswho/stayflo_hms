import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { DashboardHeader } from '@/features/dashboard/DashboardHeader';
import { PropertySwitcher } from '@/features/tenancy/components/PropertySwitcher';
import { getAccessibleProperties } from '@/features/tenancy/queries';
import { can } from '@/server/rbac';
import { requireOrgContext } from '@/server/tenant';

type DashboardLayoutProps = {
  params: Promise<{ locale: string }>;
  children: React.ReactNode;
};

export async function generateMetadata(props: DashboardLayoutProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({
    locale,
    namespace: 'DashboardLayout',
  });

  return {
    title: t('meta_title'),
    description: t('meta_description'),
  };
}

export default async function DashboardLayout(props: DashboardLayoutProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);

  const t = await getTranslations({
    locale,
    namespace: 'DashboardLayout',
  });
  const ctx = await requireOrgContext();
  // Hidden for users who can't manage staff (PRD FR-2.3); the page and its action check again
  const showStaff = can(ctx, 'staff.manage');
  const properties = await getAccessibleProperties(ctx);

  return (
    <>
      {/* The app's chrome stays off paper: printed pages (the registration card) are the page alone */}
      <div className="
        border-b bg-card
        print:hidden
      "
      >
        <div className="
          mx-auto flex max-w-7xl items-center justify-between px-3 py-4
        "
        >
          <DashboardHeader
            propertySwitcher={<PropertySwitcher properties={properties} />}
            menu={[
              {
                href: '/dashboard',
                label: t('home'),
              },
              { href: '/dashboard/properties', label: t('properties') },
              ...(can(ctx, 'guest.read') ? [{ href: '/dashboard/guests', label: t('guests') }] : []),
              ...(showStaff ? [{ href: '/dashboard/staff', label: t('staff') }] : []),
              {
                href: '/dashboard/organization-profile/organization-members',
                label: t('members'),
              },
              {
                href: '/dashboard/organization-profile',
                label: t('settings'),
              },
            ]}
          />
        </div>
      </div>

      <div className="min-h-[calc(100vh-72px)]">
        <div className="mx-auto max-w-7xl px-3 pt-6 pb-16">
          {props.children}
        </div>
      </div>
    </>
  );
}

export const dynamic = 'force-dynamic';
