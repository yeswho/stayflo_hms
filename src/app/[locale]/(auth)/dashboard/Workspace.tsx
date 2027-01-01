import type { NavGroup, NavItem } from '@/features/dashboard/WorkspaceNav';
import type { OrgContext, TenantContext } from '@/server/tenant';
import { currentUser } from '@clerk/nextjs/server';
import { CalendarClock } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { cookies } from 'next/headers';
import { DualDate } from '@/components/DualDate';
import { MarketProvider } from '@/components/MarketProvider';
import { AppHeader } from '@/features/dashboard/AppHeader';
import { ImpersonationBanner } from '@/features/dashboard/ImpersonationBanner';
import { SIDEBAR_COOKIE, WorkspaceDrawer, WorkspaceSidebar } from '@/features/dashboard/WorkspaceNav';
import { PropertySwitcher } from '@/features/tenancy/components/PropertySwitcher';
import { getAccessibleProperties, getBranding, isOrgSuspended } from '@/features/tenancy/queries';
import { can, isOwnRecordsOnly } from '@/server/rbac';
import { dateInTimeZone } from '@/utils/BusinessDate';
import { cn } from '@/utils/Helpers';
import { marketOf } from '@/utils/markets';

/**
 * The staff app's one shell, shared by the property workspace (`[propertySlug]/layout.tsx`) and the
 * organization pages (`(org)/layout.tsx`): one header (switchers, the business date, theme, language,
 * user) and a left sidebar of the pages this user may open, grouped by department.
 *
 * `property` is the property the links point at: the open one inside a property, and on organization pages
 * the one the user last worked in (or their first), so the sidebar stays the same everywhere. With no
 * property at all, only the Organization group shows. Links are filtered here by permission, which is
 * cosmetic: every page and action checks again.
 */
export async function Workspace(props: { org: OrgContext; property: TenantContext | null; children: React.ReactNode }) {
  const { org, property: ctx } = props;
  const t = await getTranslations('PropertyLayout');
  const properties = await getAccessibleProperties(org);
  const suspended = await isOrgSuspended(org);
  const branding = await getBranding(org);
  const collapsed = (await cookies()).get(SIDEBAR_COOKIE)?.value === 'collapsed';
  // StayFlo support signed in as this user (Clerk actor token): name whose account it is
  const impersonated = org.impersonatorUserId ? await currentUser() : null;
  const impersonatedName = impersonated
    && ([impersonated.firstName, impersonated.lastName].filter(Boolean).join(' ')
      || impersonated.primaryEmailAddress?.emailAddress
      || impersonated.id);

  const item = (show: boolean, href: string, label: string, icon: NavItem['icon']): NavItem[] =>
    show ? [{ href, label, icon }] : [];
  const guests = item(can(org, 'guest.read'), '/dashboard/guests', t('guests'), 'guests');
  const base = ctx ? `/dashboard/${ctx.propertySlug}` : '';
  const propertyGroups: NavGroup[] = ctx
    ? [
        {
          id: 'operations',
          label: t('group_operations'),
          items: [
            ...item(true, base, t('front_desk'), 'overview'),
            ...item(can(ctx, 'reservation.read'), `${base}/tape-chart`, t('tape_chart'), 'tape-chart'),
            ...item(can(ctx, 'reservation.create'), `${base}/reservations/new`, t('new_booking'), 'new-booking'),
            ...item(can(ctx, 'reservation.read'), `${base}/channel-bookings`, t('channel_bookings'), 'channel-bookings'),
            ...item(can(ctx, 'group_block.read'), `${base}/groups`, t('groups'), 'groups'),
            ...item(can(ctx, 'event.read'), `${base}/events`, t('events'), 'events'),
            ...item(can(ctx, 'frontdesk.checkin') && can(ctx, 'reservation.create') && can(ctx, 'room.assign'), `${base}/walk-in`, t('walk_in'), 'walk-in'),
            ...guests,
            ...item(can(ctx, 'stores.read'), `${base}/stores`, t('stores'), 'stores'),
          ],
        },
        {
          id: 'rates',
          label: t('group_rates'),
          items: [
            ...item(can(ctx, 'rates.read'), `${base}/availability`, t('availability'), 'availability'),
            ...item(can(ctx, 'rates.read'), `${base}/inventory`, t('inventory'), 'inventory'),
            ...item(can(ctx, 'rates.read'), `${base}/rates`, t('rates'), 'rate-grid'),
            ...item(can(ctx, 'rates.read'), `${base}/rates/plans`, t('rate_plans'), 'rate-plans'),
            ...item(can(ctx, 'rates.read'), `${base}/rates/rules`, t('pricing_rules'), 'pricing-rules'),
          ],
        },
        {
          id: 'housekeeping',
          label: t('group_housekeeping'),
          items: [
            ...item(can(ctx, 'hk.read') && !isOwnRecordsOnly(ctx, 'hk.read'), `${base}/housekeeping`, t('housekeeping'), 'room-board'),
            ...item(can(ctx, 'hk.assign'), `${base}/housekeeping/tasks`, t('hk_tasks'), 'hk-tasks'),
            ...item(can(ctx, 'hk.read') && can(ctx, 'hk.update_status'), `${base}/housekeeping/my-tasks`, t('my_tasks'), 'my-tasks'),
            ...item(can(ctx, 'maintenance.create') || can(ctx, 'maintenance.manage'), `${base}/maintenance`, t('maintenance'), 'maintenance'),
            ...item(can(ctx, 'room.block'), `${base}/room-blocks`, t('room_blocks'), 'room-blocks'),
          ],
        },
        {
          id: 'restaurant',
          label: t('group_restaurant'),
          items: [
            ...item(can(ctx, 'kot.read'), `${base}/kitchen`, t('kitchen'), 'kitchen'),
            ...item(can(ctx, 'kot.deliver'), `${base}/waiter`, t('waiter'), 'waiter'),
            ...item(can(ctx, 'stores.request') || can(ctx, 'stores.issue'), `${base}/stores/requests`, t('stock_requests'), 'stock-requests'),
            ...item(can(ctx, 'menu.read'), `${base}/settings/menu`, t('menu'), 'menu'),
            ...item(can(ctx, 'room_qr.manage'), `${base}/settings/room-qr`, t('room_qr'), 'room-qr'),
          ],
        },
        {
          id: 'finance',
          label: t('group_finance'),
          items: [
            ...item(can(ctx, 'folio.read'), `${base}/house-accounts`, t('house_accounts'), 'house-accounts'),
            ...item(can(ctx, 'city_ledger.read'), `${base}/city-ledger`, t('city_ledger'), 'city-ledger'),
            ...item(can(ctx, 'expense.record') || can(ctx, 'expense.approve'), `${base}/expenses`, t('expenses'), 'expenses'),
            ...item(can(ctx, 'cash.count') || can(ctx, 'cash.transfer'), `${base}/cash`, t('cash'), 'cash'),
            ...item(can(ctx, 'payables.read'), `${base}/vendors`, t('vendors'), 'vendors'),
            ...item(can(ctx, 'night_audit.run'), `${base}/night-audit`, t('night_audit'), 'night-audit'),
            ...item(can(ctx, 'accounting.read'), `${base}/accounting/trial-balance`, t('trial_balance'), 'trial-balance'),
            ...item(can(ctx, 'reports.read'), `${base}/reports`, t('reports'), 'reports'),
          ],
        },
        {
          id: 'settings',
          label: t('group_settings'),
          items: [
            ...item(true, `${base}/settings/rooms`, t('rooms'), 'rooms'),
            ...item(can(ctx, 'inventory.manage') || can(ctx, 'event.read'), `${base}/settings/venues`, t('venues'), 'venues'),
            ...item(can(ctx, 'accounting.read'), `${base}/settings/accounting`, t('accounting'), 'accounting'),
            ...item(can(ctx, 'payment_provider.manage'), `${base}/settings/payments`, t('payment_gateways'), 'payments'),
            ...item(marketOf(ctx.country) === 'NP' && can(ctx, 'property.settings.manage'), `${base}/settings/ird`, t('ird'), 'ird'),
            ...item(can(ctx, 'channel.manage'), `${base}/settings/channels`, t('channels'), 'channels'),
            ...item(can(ctx, 'property.settings.manage'), `${base}/settings/website`, t('website'), 'website'),
            ...item(can(ctx, 'property.settings.manage'), `${base}/settings`, t('settings'), 'settings'),
          ],
        },
      ]
    : [];
  const groups: NavGroup[] = [
    ...propertyGroups,
    {
      id: 'organization',
      label: t('group_organization'),
      items: [
        ...item(true, '/dashboard/properties', t('properties'), 'properties'),
        // Guests sit under Operations when there is a property to work in
        ...(ctx ? [] : guests),
        ...item(can(org, 'staff.manage'), '/dashboard/staff', t('staff'), 'staff'),
        ...item(can(org, 'import.manage'), '/dashboard/imports', t('imports'), 'imports'),
        ...item(can(org, 'group.reports.read'), '/dashboard/consolidation', t('group_reports'), 'consolidation'),
        ...item(can(org, 'org.billing.manage'), '/dashboard/billing', t('billing'), 'billing'),
        ...item(can(org, 'org.branding.manage'), '/dashboard/branding', t('branding'), 'branding'),
        ...item(true, '/dashboard/organization-profile/organization-members', t('members'), 'members'),
        ...item(true, '/dashboard/organization-profile', t('organization_settings'), 'organization'),
      ],
    },
  ].filter(group => group.items.length > 0);

  const date = ctx && <span className="num"><DualDate date={ctx.businessDate} calendar={ctx.fiscalCalendar} /></span>;
  // A business date after the property's calendar date means a day was closed early (see the Night Audit page)
  const ahead = ctx !== null && ctx.businessDate > dateInTimeZone(new Date(), ctx.timezone);

  return (
    <>
      <AppHeader
        logoUrl={branding.logoUrl}
        orgName={branding.orgName}
        propertySwitcher={<PropertySwitcher properties={properties} homeSlug={ctx?.propertySlug} />}
        leading={(
          <>
            <a
              href="#main"
              className="
                sr-only rounded-md bg-primary px-3 py-1.5 text-sm
                text-primary-foreground
                focus:not-sr-only focus:absolute focus:top-2 focus:left-2
                focus:z-50
              "
            >
              {t('skip_to_content')}
            </a>
            <WorkspaceDrawer
              groups={groups}
              title={ctx?.propertyName ?? t('group_organization')}
              status={date && (
                <>
                  {`${t('business_date')}: `}
                  {date}
                </>
              )}
            />
          </>
        )}
        status={date && (
          <p
            className={cn(`
              mr-1 flex h-7 items-center gap-1.5 rounded-full border bg-card
              px-2.5 text-xs
              max-md:hidden
            `, ahead && 'border-signal-warn/50 bg-signal-warn/10')}
            title={ahead ? t('business_date_ahead') : undefined}
          >
            <CalendarClock
              aria-hidden="true"
              className="size-3.5 text-muted-foreground"
            />
            <span className="sr-only">{`${t('business_date')}: `}</span>
            {date}
            {ahead && <span className="font-medium text-signal-warn">{t('business_date_ahead_short')}</span>}
          </p>
        )}
      />
      <div className="flex">
        <WorkspaceSidebar groups={groups} collapsed={collapsed} />
        <main
          id="main"
          className={cn(`
            min-w-0 flex-1 px-4 pt-6 pb-16
            sm:px-6
            print:p-0
          `, impersonatedName && 'pb-28')}
        >
          <div className="mx-auto max-w-[1400px]">
            {suspended && (
              <p
                role="status"
                className="
                  mb-4 rounded-md border border-signal-danger/40
                  bg-signal-danger/10 px-4 py-3 text-sm
                  print:hidden
                "
              >
                <span className="font-medium">{t('suspended_title')}</span>
                {' '}
                <span className="text-muted-foreground">{t('suspended_body')}</span>
              </p>
            )}
            {ctx ? <MarketProvider country={ctx.country}>{props.children}</MarketProvider> : props.children}
          </div>
        </main>
      </div>
      {impersonatedName && <ImpersonationBanner userName={impersonatedName} />}
    </>
  );
}
