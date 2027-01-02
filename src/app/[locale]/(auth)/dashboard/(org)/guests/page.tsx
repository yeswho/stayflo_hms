import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { createGuest, lookupGuests, openGuestIdScan, requestGuestIdScanUpload, revealGuestPii, updateGuest } from '@/features/guests/actions';
import { GuestsWorkspace } from '@/features/guests/components/GuestsWorkspace';
import { searchGuests } from '@/features/guests/queries';
import { getGroupCountry } from '@/features/tenancy/queries';
import { can } from '@/server/rbac';
import { storageConfigured } from '@/server/storage';
import { requireOrgContext } from '@/server/tenant';

type GuestsPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ q?: string | string[]; page?: string | string[] }>;
};

const PAGE_SIZE = 50;

export async function generateMetadata(props: GuestsPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Guests' });

  return { title: t('title_bar') };
}

/** Guest profiles shared by the group's properties (Unit 2.1). Read: guest.read; create and edit: guest.manage. */
export default async function GuestsPage(props: GuestsPageProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Guests' });
  const ctx = await requireOrgContext();
  if (!can(ctx, 'guest.read')) {
    notFound();
  }
  const params = await props.searchParams;
  const query = typeof params.q === 'string' ? params.q.trim().slice(0, 100) : '';
  const page = Math.min(Math.max(Number.parseInt(typeof params.page === 'string' ? params.page : '1', 10) || 1, 1), 1000);
  const { rows, hasMore } = await searchGuests(ctx, { q: query, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });

  return (
    <>
      <PageHeader help={<PageGuide page="guests" />} title={t('title_bar')} description={t('title_bar_description')} />
      <GuestsWorkspace
        rows={rows}
        query={query}
        phoneCountry={await getGroupCountry(ctx)}
        page={page}
        hasMore={hasMore}
        canSeePii={can(ctx, 'guest.pii.read')}
        lookup={lookupGuests}
        actions={can(ctx, 'guest.manage')
          ? { createGuest, updateGuest, revealGuestPii, idScans: { upload: (await storageConfigured()) ? requestGuestIdScanUpload : null, open: openGuestIdScan } }
          : undefined}
      />
    </>
  );
}
