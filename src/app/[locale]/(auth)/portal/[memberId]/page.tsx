import type { Metadata } from 'next';
import type { PartnerContext } from '@/server/partner-action';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PortalWorkspace } from '@/features/partners/components/PortalWorkspace';
import { PortalSearchInput } from '@/features/partners/model';
import { bookAsPartner, cancelAsPartner } from '@/features/partners/portal-actions';
import { getPortalOverview, searchPortal } from '@/features/partners/queries';
import { requirePartner } from '@/server/partner-action';
import { addDays } from '@/utils/BusinessDate';

type PortalPageProps = {
  params: Promise<{ locale: string; memberId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata(props: PortalPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Portal' });
  return { title: t('portal') };
}

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/**
 * One company account's partner portal at one hotel (Unit 12.2, FR-24.2): search the account's own rates,
 * book them, cancel its bookings, and see what it owes. 404 unless the signed-in user's membership is active.
 */
export default async function PortalPage(props: PortalPageProps) {
  const { locale, memberId } = await props.params;
  setRequestLocale(locale);
  let ctx: PartnerContext;
  try {
    ctx = await requirePartner(memberId);
  } catch {
    notFound();
  }
  const overview = await getPortalOverview(ctx);
  const query = await props.searchParams;
  const asked = PortalSearchInput.safeParse({ arrival: one(query.arrival), departure: one(query.departure), adults: one(query.adults) ?? 2, children: one(query.children) ?? 0 });
  const search = asked.success ? asked.data : { arrival: overview.businessDate, departure: addDays(overview.businessDate, 1), adults: 2, children: 0 };
  const results = await searchPortal(ctx, search);

  return (
    <PortalWorkspace
      memberId={memberId}
      overview={overview}
      search={search}
      searchInvalid={!asked.success && query.arrival !== undefined}
      results={results}
      actions={{ book: bookAsPartner, cancel: cancelAsPartner }}
    />
  );
}
