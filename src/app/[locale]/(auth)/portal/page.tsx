import type { Metadata } from 'next';
import { SignOutButton } from '@clerk/nextjs';
import { currentUser } from '@clerk/nextjs/server';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Link } from '@/libs/I18nNavigation';
import { partnerPortals } from '@/server/partner-action';
import { getI18nPath } from '@/utils/Helpers';

type PortalHomeProps = { params: Promise<{ locale: string }> };

export async function generateMetadata(props: PortalHomeProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'Portal' });
  return { title: t('portal') };
}

/**
 * The partner portal's front door (Unit 12.2): claims the signed-in user's invitations, then opens their one
 * portal, or lists them when they book for several hotels or accounts.
 */
export default async function PortalHome(props: PortalHomeProps) {
  const { locale } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'Portal' });
  const found = await partnerPortals();
  const portals = found?.portals ?? [];
  if (portals.length === 1) {
    redirect(getI18nPath(`/portal/${portals[0]!.memberId}`, locale));
  }

  if (portals.length === 0) {
    const user = await currentUser();
    const email = user?.primaryEmailAddress?.emailAddress ?? '';
    return (
      <div className="mx-auto max-w-md space-y-4 py-16">
        <h1 className="text-xl font-semibold text-balance">{t('none_title')}</h1>
        <p className="text-sm text-muted-foreground">{t('none_body', { email })}</p>
        <SignOutButton>
          <Button type="button" variant="outline">{t('sign_out')}</Button>
        </SignOutButton>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t('choose_title')}</h1>
      <ul className="divide-y rounded-md border bg-card">
        {portals.map(portal => (
          <li key={portal.memberId}>
            <Link
              href={`/portal/${portal.memberId}`}
              className="
                flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1
                px-4 py-3 text-sm outline-none
                hover:bg-muted/50
                focus-visible:ring-2 focus-visible:ring-ring
                focus-visible:ring-inset
              "
            >
              <span className="font-medium">{portal.propertyName}</span>
              <span className="text-muted-foreground">{portal.accountName}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
