import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { linkEventGroup } from '@/features/events/actions';
import { getGroupPrefill } from '@/features/events/queries';
import { horizonEnd } from '@/features/inventory';
import { createGroupBlock } from '@/features/reservations/actions';
import { GroupBlocks } from '@/features/reservations/components/GroupBlocks';
import { getGroupBlocks, getGroupChoices } from '@/features/reservations/groupQueries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type GroupsPageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
  searchParams: Promise<{ past?: string | string[]; event?: string | string[] }>;
};

export async function generateMetadata(props: GroupsPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Groups' });

  return { title: t('title_bar') };
}

/**
 * Group blocks (Units 12.1, 14.4; FR-24.1, FR-27.4). Needs group_block.read; holding rooms needs
 * group_block.manage. `?event=<id>` starts a block for that event's overnight guests: the sheet opens with
 * its name, nights and contact, and the new block is linked to the event (event.manage).
 */
export default async function GroupsPage(props: GroupsPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Groups' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'group_block.read')) {
    notFound();
  }
  const search = await props.searchParams;
  const past = search.past === '1';
  const manage = can(ctx, 'group_block.manage');
  const eventId = z.uuid().safeParse(search.event);
  const [blocks, choices, prefill] = await Promise.all([
    getGroupBlocks(ctx, { past }),
    manage ? getGroupChoices(ctx) : { types: [], plans: [] },
    manage && can(ctx, 'event.manage') && eventId.success ? getGroupPrefill(ctx, eventId.data) : null,
  ]);
  const property = { propertySlug: ctx.propertySlug, propertyId: ctx.propertyId };

  return (
    <>
      <PageHeader help={<PageGuide page="groups" />} title={t('title_bar')} description={t('title_bar_description')} />
      <GroupBlocks
        property={property}
        blocks={blocks}
        past={past}
        currency={ctx.currency}
        businessDate={ctx.businessDate}
        horizonEnd={horizonEnd(ctx.businessDate)}
        choices={choices}
        createBlock={manage && choices.types.length > 0 && choices.plans.length > 0 ? createGroupBlock : null}
        prefill={prefill}
        linkEvent={prefill ? linkEventGroup : null}
      />
    </>
  );
}
