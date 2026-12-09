import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { TitleBar } from '@/features/dashboard/TitleBar';
import { acknowledgePrechecks, retryAudit, startAudit } from '@/features/night-audit/actions';
import { NightAuditPrechecks } from '@/features/night-audit/components/NightAuditPrechecks';
import { getNightAudit } from '@/features/night-audit/queries';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';

type NightAuditPageProps = { params: Promise<{ locale: string; propertySlug: string }> };

export async function generateMetadata(props: NightAuditPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'NightAudit' });

  return { title: t('title_bar') };
}

/** Night audit: pre-checks (FR-14.1, Unit 4.9), then start and follow the run (FR-14.2, FR-14.4, Unit 4.10). Needs night_audit.run (PRD §3). */
export default async function NightAuditPage(props: NightAuditPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'NightAudit' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'night_audit.run')) {
    notFound();
  }

  return (
    <>
      <TitleBar title={t('title_bar')} description={t('title_bar_description')} />
      <NightAuditPrechecks
        data={await getNightAudit(ctx)}
        currency={ctx.currency}
        calendar={ctx.fiscalCalendar}
        timezone={ctx.timezone}
        property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
        acknowledge={acknowledgePrechecks}
        start={startAudit}
        retry={retryAudit}
      />
    </>
  );
}
