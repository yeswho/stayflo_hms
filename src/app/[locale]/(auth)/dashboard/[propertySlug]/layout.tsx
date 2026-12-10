import { getTranslations } from 'next-intl/server';
import { DualDate } from '@/components/DualDate';
import { Link } from '@/libs/I18nNavigation';
import { can, isOwnRecordsOnly } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type PropertyLayoutProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
  children: React.ReactNode;
};

/**
 * Property workspace (ADR-022). The slug is resolved inside the session's organization and checked
 * against the user's grants on every request; a miss is a 404.
 */
export default async function PropertyLayout(props: PropertyLayoutProps) {
  const { locale, propertySlug } = await props.params;
  const ctx = await requireTenantPage(propertySlug);
  const t = await getTranslations({ locale, namespace: 'PropertyLayout' });

  return (
    <>
      <div className="
        mb-6 flex flex-wrap items-center justify-between gap-3 rounded-md border
        bg-card px-5 py-3
        print:hidden
      "
      >
        <div>
          <div className="font-semibold">{ctx.propertyName}</div>
          <div className="text-xs text-muted-foreground">
            {t('business_date')}
            {': '}
            <DualDate date={ctx.businessDate} calendar={ctx.fiscalCalendar} />
          </div>
        </div>
        <nav>
          <ul className="flex gap-4 text-sm font-medium">
            <li><Link href={`/dashboard/${ctx.propertySlug}`}>{t('overview')}</Link></li>
            {can(ctx, 'reservation.read') && (
              <li><Link href={`/dashboard/${ctx.propertySlug}/tape-chart`}>{t('tape_chart')}</Link></li>
            )}
            {can(ctx, 'reservation.create') && (
              <li><Link href={`/dashboard/${ctx.propertySlug}/reservations/new`}>{t('new_booking')}</Link></li>
            )}
            {can(ctx, 'frontdesk.checkin') && can(ctx, 'reservation.create') && can(ctx, 'room.assign') && (
              <li><Link href={`/dashboard/${ctx.propertySlug}/walk-in`}>{t('walk_in')}</Link></li>
            )}
            {can(ctx, 'rates.read') && (
              <>
                <li><Link href={`/dashboard/${ctx.propertySlug}/availability`}>{t('availability')}</Link></li>
                <li><Link href={`/dashboard/${ctx.propertySlug}/inventory`}>{t('inventory')}</Link></li>
                <li><Link href={`/dashboard/${ctx.propertySlug}/rates`}>{t('rates')}</Link></li>
                <li><Link href={`/dashboard/${ctx.propertySlug}/rates/plans`}>{t('rate_plans')}</Link></li>
              </>
            )}
            <li><Link href={`/dashboard/${ctx.propertySlug}/settings/rooms`}>{t('rooms')}</Link></li>
            {can(ctx, 'hk.read') && !isOwnRecordsOnly(ctx, 'hk.read') && (
              <li><Link href={`/dashboard/${ctx.propertySlug}/housekeeping`}>{t('housekeeping')}</Link></li>
            )}
            {can(ctx, 'hk.assign') && (
              <li><Link href={`/dashboard/${ctx.propertySlug}/housekeeping/tasks`}>{t('hk_tasks')}</Link></li>
            )}
            {can(ctx, 'hk.read') && can(ctx, 'hk.update_status') && (
              <li><Link href={`/dashboard/${ctx.propertySlug}/housekeeping/my-tasks`}>{t('my_tasks')}</Link></li>
            )}
            {(can(ctx, 'maintenance.create') || can(ctx, 'maintenance.manage')) && (
              <li><Link href={`/dashboard/${ctx.propertySlug}/maintenance`}>{t('maintenance')}</Link></li>
            )}
            {can(ctx, 'room.block') && (
              <li><Link href={`/dashboard/${ctx.propertySlug}/room-blocks`}>{t('room_blocks')}</Link></li>
            )}
            {can(ctx, 'folio.read') && (
              <li><Link href={`/dashboard/${ctx.propertySlug}/house-accounts`}>{t('house_accounts')}</Link></li>
            )}
            {can(ctx, 'kot.read') && (
              <li><Link href={`/dashboard/${ctx.propertySlug}/kitchen`}>{t('kitchen')}</Link></li>
            )}
            {can(ctx, 'kot.deliver') && (
              <li><Link href={`/dashboard/${ctx.propertySlug}/waiter`}>{t('waiter')}</Link></li>
            )}
            {can(ctx, 'menu.read') && (
              <li><Link href={`/dashboard/${ctx.propertySlug}/settings/menu`}>{t('menu')}</Link></li>
            )}
            {can(ctx, 'room_qr.manage') && (
              <li><Link href={`/dashboard/${ctx.propertySlug}/settings/room-qr`}>{t('room_qr')}</Link></li>
            )}
            {can(ctx, 'accounting.read') && (
              <li><Link href={`/dashboard/${ctx.propertySlug}/settings/accounting`}>{t('accounting')}</Link></li>
            )}
            {can(ctx, 'accounting.read') && (
              <li><Link href={`/dashboard/${ctx.propertySlug}/accounting/trial-balance`}>{t('trial_balance')}</Link></li>
            )}
            {can(ctx, 'night_audit.run') && (
              <li><Link href={`/dashboard/${ctx.propertySlug}/night-audit`}>{t('night_audit')}</Link></li>
            )}
            {can(ctx, 'reports.read') && (
              <li><Link href={`/dashboard/${ctx.propertySlug}/reports`}>{t('reports')}</Link></li>
            )}
            {can(ctx, 'payment_provider.manage') && (
              <li><Link href={`/dashboard/${ctx.propertySlug}/settings/payments`}>{t('payment_gateways')}</Link></li>
            )}
            {can(ctx, 'property.settings.manage') && (
              <li><Link href={`/dashboard/${ctx.propertySlug}/settings`}>{t('settings')}</Link></li>
            )}
          </ul>
        </nav>
      </div>
      {props.children}
    </>
  );
}
