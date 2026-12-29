import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageHeader } from '@/components/PageHeader';
import { createGuest, lookupGuests, openGuestIdScan, requestGuestIdScanUpload, revealGuestPii } from '@/features/guests/actions';
import { horizonEnd } from '@/features/inventory';
import { pickUpReservation, releaseGroupBlock, saveGroupDeposits, updateGroupBlock } from '@/features/reservations/actions';
import { getGroupBlock, getGroupChoices } from '@/features/reservations/groupQueries';
import { can } from '@/server/rbac';
import { storageConfigured } from '@/server/storage';
import { requireTenantPage } from '@/server/tenant';
import { GroupWorkspace } from './GroupWorkspace';

type GroupPageProps = {
  params: Promise<{ locale: string; propertySlug: string; blockId: string }>;
};

export async function generateMetadata(props: GroupPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Groups' });

  return { title: t('title_bar') };
}

/** One group block (Unit 12.1): its rooms, rooming list and deposits. Needs group_block.read. */
export default async function GroupPage(props: GroupPageProps) {
  const { locale, propertySlug, blockId } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Groups' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'group_block.read') || !z.uuid().safeParse(blockId).success) {
    notFound();
  }
  const manage = can(ctx, 'group_block.manage');
  const [block, choices] = await Promise.all([getGroupBlock(ctx, blockId), manage ? getGroupChoices(ctx) : { types: [], plans: [] }]);
  if (!block) {
    notFound();
  }

  return (
    <>
      <PageHeader title={block.name} description={t('detail_description')} />
      <GroupWorkspace
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        block={block}
        choices={choices}
        horizonEnd={horizonEnd(ctx.businessDate)}
        manage={manage ? { update: updateGroupBlock, release: releaseGroupBlock, saveDeposits: saveGroupDeposits } : null}
        pickUp={can(ctx, 'reservation.create') ? pickUpReservation : null}
        canOpenAccount={can(ctx, 'folio.read')}
        lookupGuests={lookupGuests}
        newGuest={can(ctx, 'guest.manage')
          ? {
              createGuest,
              revealGuestPii,
              guestIdScans: { upload: (await storageConfigured()) ? requestGuestIdScanUpload : null, open: openGuestIdScan },
              canSeePii: can(ctx, 'guest.pii.read'),
              country: ctx.country,
            }
          : null}
      />
    </>
  );
}
