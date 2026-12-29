import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageHeader } from '@/components/PageHeader';
import { StatusBadge } from '@/components/StatusBadge';
import { recordArPayment, saveCompanyAccount, sendStatement, writeOffItem } from '@/features/city-ledger/actions';
import { CompanyAccountDetail } from '@/features/city-ledger/components/CompanyAccountDetail';
import { getCompanyAccount } from '@/features/city-ledger/queries';
import { invitePartner, revokePartner, setAccountPlans } from '@/features/partners/actions';
import { PartnerAccess } from '@/features/partners/components/PartnerAccess';
import { getPartnerAccess } from '@/features/partners/queries';
import { Link } from '@/libs/I18nNavigation';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type CompanyAccountPageProps = { params: Promise<{ locale: string; propertySlug: string; accountId: string }> };

export async function generateMetadata(props: CompanyAccountPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'CityLedger' });

  return { title: t('title_bar') };
}

/**
 * One company account of the city ledger (Unit 11.3), with its partner portal (Unit 12.2) unless it is an
 * OTA's. Needs city_ledger.read; each action its own permission.
 */
export default async function CompanyAccountPage(props: CompanyAccountPageProps) {
  const { locale, propertySlug, accountId } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'CityLedger' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'city_ledger.read') || !z.uuid().safeParse(accountId).success) {
    notFound();
  }
  const detail = await getCompanyAccount(ctx, accountId);
  if (!detail) {
    notFound();
  }
  const manage = can(ctx, 'city_ledger.manage');
  const access = detail.account.kind === 'ota' ? null : await getPartnerAccess(ctx, detail.account.id);

  return (
    <>
      <PageHeader
        title={detail.account.name}
        description={detail.account.kind === 'ota' ? t('detail_description_ota') : t('detail_description')}
        actions={!detail.account.isActive ? <StatusBadge tone="neutral">{t('inactive')}</StatusBadge> : undefined}
      />
      <Link
        href={`/dashboard/${ctx.propertySlug}/city-ledger`}
        className="
          text-sm text-muted-foreground underline-offset-4
          hover:text-foreground hover:underline
        "
      >
        {t('back')}
      </Link>
      <div className="mt-4">
        <CompanyAccountDetail
          detail={detail}
          currency={ctx.currency}
          property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
          actions={{
            save: manage ? saveCompanyAccount : null,
            pay: can(ctx, 'city_ledger.payment') ? recordArPayment : null,
            writeOff: can(ctx, 'city_ledger.write_off') ? writeOffItem : null,
            sendStatement: manage ? sendStatement : null,
          }}
          portal={access && (
            <PartnerAccess
              accountId={detail.account.id}
              accountName={detail.account.name}
              access={access}
              property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
              timezone={ctx.timezone}
              actions={{
                invite: manage && detail.account.isActive ? invitePartner : null,
                revoke: manage ? revokePartner : null,
                setPlans: manage && detail.account.isActive ? setAccountPlans : null,
              }}
            />
          )}
        />
      </div>
    </>
  );
}
