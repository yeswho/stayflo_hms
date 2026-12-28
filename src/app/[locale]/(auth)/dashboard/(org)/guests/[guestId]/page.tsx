import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/PageHeader';
import { createGuest, openGuestIdScan, requestGuestIdScanUpload, revealGuestPii, updateGuest } from '@/features/guests/actions';
import { GuestProfile } from '@/features/guests/components/GuestProfile';
import { getGuest } from '@/features/guests/queries';
import { GuestStays } from '@/features/reservations/components/GuestStays';
import { getGuestStays } from '@/features/reservations/queries';
import { getGroupCountry } from '@/features/tenancy/queries';
import { Link } from '@/libs/I18nNavigation';
import { can } from '@/server/rbac';
import { storageConfigured } from '@/server/storage';
import { requireOrgContext } from '@/server/tenant';

type GuestPageProps = {
  params: Promise<{ locale: string; guestId: string }>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function load(guestId: string) {
  const ctx = await requireOrgContext();
  if (!can(ctx, 'guest.read') || !UUID.test(guestId)) {
    notFound();
  }
  const guest = await getGuest(ctx, guestId);
  if (!guest) {
    notFound();
  }
  return { ctx, guest };
}

export async function generateMetadata(props: GuestPageProps): Promise<Metadata> {
  const { guestId } = await props.params;
  const { guest } = await load(guestId);

  return { title: `${guest.firstName} ${guest.lastName}`.trim() };
}

/** One guest's profile (Unit 2.1). Another org's guest is a 404, like an unknown id. */
export default async function GuestPage(props: GuestPageProps) {
  const { locale, guestId } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Guests' });
  const { ctx, guest } = await load(guestId);

  return (
    <>
      <Link
        href="/dashboard/guests"
        className="
          mb-4 inline-block text-sm text-muted-foreground underline-offset-4
          hover:underline
        "
      >
        {t('back_to_guests')}
      </Link>
      <PageHeader title={`${guest.firstName} ${guest.lastName}`.trim()} description={t('profile_description')} />
      <GuestProfile
        guest={guest}
        phoneCountry={await getGroupCountry(ctx)}
        actions={can(ctx, 'guest.manage')
          ? { createGuest, updateGuest, revealGuestPii, idScans: { upload: (await storageConfigured()) ? requestGuestIdScanUpload : null, open: openGuestIdScan } }
          : undefined}
        revealPii={can(ctx, 'guest.pii.read') ? revealGuestPii : undefined}
        stays={<GuestStays stays={await getGuestStays(ctx, guest.id)} />}
      />
    </>
  );
}
