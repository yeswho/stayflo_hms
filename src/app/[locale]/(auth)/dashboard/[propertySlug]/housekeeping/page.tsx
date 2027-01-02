import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { StatusBoard } from '@/features/housekeeping/components/StatusBoard';
import { getHousekeepers, getRoomStatusBoard } from '@/features/housekeeping/queries';
import { setHkStatus } from '@/features/inventory/actions';
import { HK_TRANSITIONS } from '@/features/inventory/model';
import { can, isOwnRecordsOnly } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type HousekeepingPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: HousekeepingPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Housekeeping' });

  return { title: t('title_bar') };
}

/**
 * The room status board (Unit 3.1, FR-9.1). Needs hk.read for every room: attendants, who see only their
 * own rooms, get their task list in Unit 3.2.
 */
export default async function HousekeepingPage(props: HousekeepingPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Housekeeping' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'hk.read') || isOwnRecordsOnly(ctx, 'hk.read')) {
    notFound();
  }
  const update = can(ctx, 'hk.update_status') && !isOwnRecordsOnly(ctx, 'hk.update_status');

  return (
    <>
      <PageHeader help={<PageGuide page="roomBoard" />} title={t('title_bar')} description={t('title_bar_description')} />
      <StatusBoard
        rooms={await getRoomStatusBoard(ctx)}
        housekeepers={await getHousekeepers(ctx)}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        can={{ update, inspect: update, block: can(ctx, 'room.block') }}
        transitions={HK_TRANSITIONS}
        setStatus={setHkStatus}
      />
    </>
  );
}
