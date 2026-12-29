import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/PageHeader';
import { horizonEnd } from '@/features/inventory';
import { createGroupBlock } from '@/features/reservations/actions';
import { GroupBlocks } from '@/features/reservations/components/GroupBlocks';
import { getGroupBlocks, getGroupChoices } from '@/features/reservations/groupQueries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type GroupsPageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
  searchParams: Promise<{ past?: string | string[] }>;
};

export async function generateMetadata(props: GroupsPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Groups' });

  return { title: t('title_bar') };
}

/** Group blocks (Unit 12.1, FR-24.1). Needs group_block.read; holding rooms needs group_block.manage. */
export default async function GroupsPage(props: GroupsPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Groups' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'group_block.read')) {
    notFound();
  }
  const past = (await props.searchParams).past === '1';
  const manage = can(ctx, 'group_block.manage');
  const [blocks, choices] = await Promise.all([getGroupBlocks(ctx, { past }), manage ? getGroupChoices(ctx) : { types: [], plans: [] }]);

  return (
    <>
      <PageHeader title={t('title_bar')} description={t('title_bar_description')} />
      <GroupBlocks
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        blocks={blocks}
        past={past}
        currency={ctx.currency}
        businessDate={ctx.businessDate}
        horizonEnd={horizonEnd(ctx.businessDate)}
        choices={choices}
        createBlock={manage && choices.types.length > 0 && choices.plans.length > 0 ? createGroupBlock : null}
      />
    </>
  );
}
