import type { Metadata } from 'next';
import type { StepState } from '@/features/onboarding/components/SetupSteps';
import type { TaxRow } from '@/features/onboarding/components/TaxesStep';
import type { SetupStep } from '@/features/onboarding/model';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { PageHeader } from '@/components/PageHeader';
import { buttonVariants } from '@/components/ui/buttonVariants';
import { bpsToPercent } from '@/features/accounting/model';
import { getAccountingSetup } from '@/features/accounting/queries';
import { PageMessage } from '@/features/dashboard/PageMessage';
import { horizonEnd } from '@/features/inventory';
import { bulkAddRooms, createRoomType } from '@/features/inventory/actions';
import { RoomSetupStep } from '@/features/inventory/components/RoomSetupStep';
import { getRoomSetup } from '@/features/inventory/queries';
import { completeSetup, setBaseRate } from '@/features/onboarding/actions';
import { BaseRateStep } from '@/features/onboarding/components/BaseRateStep';
import { SetupSteps } from '@/features/onboarding/components/SetupSteps';
import { TaxesStep } from '@/features/onboarding/components/TaxesStep';
import { SETUP_STEPS } from '@/features/onboarding/model';
import { getSetup, pendingSetupSlug } from '@/features/onboarding/queries';
import { createProperty } from '@/features/tenancy/actions';
import { CreatePropertyForm } from '@/features/tenancy/components/CreatePropertyForm';
import { Link } from '@/libs/I18nNavigation';
import { can } from '@/server/rbac';
import { requireOrgContext, requireTenantPage } from '@/server/tenant';
import { formatMoney, toDecimalString } from '@/utils/money';
import { formatAd } from '@/utils/nepali-date';

type SetupPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ property?: string; step?: string }>;
};

export async function generateMetadata(props: SetupPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'SetupPage' });

  return { title: t('title_bar') };
}

const isStep = (value: string | undefined): value is SetupStep => SETUP_STEPS.includes(value as SetupStep);

/**
 * The setup wizard (Unit 7.2, FR-1.1): property → room types → rooms → base rate → taxes review → done. It
 * opens on the first step the property hasn't done, judged from its data, so it resumes wherever the hotel
 * stopped. `?property=` picks the property; without it, the newest one not set up yet, else a new one.
 */
export default async function SetupPage(props: SetupPageProps) {
  const { locale } = await props.params;
  const search = await props.searchParams;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'SetupPage' });
  const lang = locale === 'ne' ? 'ne' : 'en';
  const org = await requireOrgContext();
  const slug = search.property ?? await pendingSetupSlug(org);

  const noAccess = (
    <PageMessage
      icon={(
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d="M0 0h24v24H0z" stroke="none" />
          <path d="M5 13a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM8 11V7a4 4 0 1 1 8 0v4" />
        </svg>
      )}
      title={t('no_access_title')}
      description={t('no_access_description')}
      button={null}
    />
  );

  // No property yet: the first step creates one, then continues here with ?property=
  if (!slug) {
    const states = { property: 'current', room_types: 'locked', rooms: 'locked', base_rate: 'locked', taxes: 'locked' } satisfies Record<SetupStep, StepState>;
    return (
      <>
        <PageHeader title={t('title_bar')} description={t('title_bar_description')} />
        {can(org, 'property.settings.manage')
          ? (
              <Layout steps={<SetupSteps states={states} shown="property" href={() => '/dashboard/setup'} />} title={t('step_property')} description={t('property_intro')}>
                <CreatePropertyForm createProperty={createProperty} then="setup" bare />
              </Layout>
            )
          : noAccess}
      </>
    );
  }

  const ctx = await requireTenantPage(slug);
  const header = <PageHeader title={t('title_property', { name: ctx.propertyName })} description={t('title_bar_description')} />;
  if (!can(ctx, 'property.settings.manage') || !can(ctx, 'inventory.manage') || !can(ctx, 'rates.manage')) {
    return (
      <>
        {header}
        {noAccess}
      </>
    );
  }

  const setup = await getSetup(ctx);
  // A done step can be opened again (to add another room type); a later one only once those before it are done
  const reachable = (step: SetupStep) => setup.done[step] || step === setup.current;
  const shown: SetupStep | 'done' = isStep(search.step) && reachable(search.step) && search.step !== 'property' ? search.step : setup.current;
  const states = Object.fromEntries(SETUP_STEPS.map(step => [
    step,
    setup.done[step] ? 'done' : step === setup.current ? 'current' : 'locked',
  ])) as Record<SetupStep, StepState>;
  const href = (step: SetupStep) => `/dashboard/setup?property=${ctx.propertySlug}&step=${step}`;
  const nextOf = (step: SetupStep) => {
    const later = SETUP_STEPS.slice(SETUP_STEPS.indexOf(step) + 1).find(s => !setup.done[s]);
    return later ? href(later) : `/dashboard/setup?property=${ctx.propertySlug}`;
  };
  const property = { propertySlug: ctx.propertySlug, propertyId: ctx.propertyId };
  const steps = <SetupSteps states={states} shown={shown} href={href} />;

  if (shown === 'done') {
    return (
      <>
        {header}
        <Layout steps={steps} title={t('done_title')} description={t('done_intro', { name: ctx.propertyName })}>
          <div className="flex flex-wrap gap-3">
            <Link className={buttonVariants()} href={`/dashboard/${ctx.propertySlug}`}>{t('done_open')}</Link>
            <Link className={buttonVariants({ variant: 'outline' })} href="/dashboard/imports">{t('done_import')}</Link>
            <Link className={buttonVariants({ variant: 'ghost' })} href="/dashboard/properties">{t('done_another')}</Link>
          </div>
          <p className="mt-6 text-sm text-muted-foreground">{t('done_import_hint')}</p>
        </Layout>
      </>
    );
  }

  let body: React.ReactNode;
  if (shown === 'room_types' || shown === 'rooms') {
    const { types, rooms } = await getRoomSetup(ctx);
    body = (
      <>
        <RoomSetupStep step={shown} property={property} types={types} rooms={rooms} action={shown === 'room_types' ? createRoomType : bulkAddRooms} />
      </>
    );
  } else if (shown === 'base_rate') {
    const { types } = await getRoomSetup(ctx);
    const prices = Object.fromEntries(Object.entries(setup.baseRate?.prices ?? {}).map(([id, minor]) => [id, toDecimalString(BigInt(minor), ctx.currency)]));
    body = (
      <BaseRateStep
        property={property}
        types={types.filter(type => type.isActive)}
        currency={ctx.currency}
        current={setup.baseRate && { ...setup.baseRate, prices }}
        range={{ from: formatAd(ctx.businessDate, lang), to: formatAd(horizonEnd(ctx.businessDate), lang) }}
        setBaseRate={setBaseRate}
        next={nextOf('base_rate')}
      />
    );
  } else if (shown === 'taxes') {
    const { taxCodes } = await getAccountingSetup(ctx);
    const taxes: TaxRow[] = taxCodes.flatMap((tax) => {
      // The version in force on the business date
      const version = tax.versions.find(v => (v.validFrom ?? '') <= ctx.businessDate && (v.validTo === null || v.validTo > ctx.businessDate));
      if (!version) {
        return [];
      }
      const rate = version.kind === 'percent'
        ? `${bpsToPercent(version.rateBps ?? 0)}%`
        : formatMoney(BigInt(version.amountMinor ?? '0'), ctx.currency, lang);
      return [{ code: tax.code, name: tax.name, rate, inclusive: version.inclusive, order: version.compoundOrder }];
    }).sort((a, b) => a.order - b.order || a.code.localeCompare(b.code));
    body = <TaxesStep property={property} taxes={taxes} accountingHref={`/dashboard/${ctx.propertySlug}/settings/accounting`} completeSetup={setup.done.taxes ? null : completeSetup} next={nextOf('taxes')} />;
  }

  return (
    <>
      {header}
      <Layout
        steps={steps}
        title={t(`step_${shown}`)}
        description={t(`${shown}_intro`)}
        // A done step opened again: carry on without saving anything
        next={setup.done[shown] ? <Link className={buttonVariants({ variant: 'outline', size: 'sm' })} href={nextOf(shown)}>{t('continue')}</Link> : null}
      >
        {body}
      </Layout>
    </>
  );
}

function Layout(props: { steps: React.ReactNode; title: string; description: string; next?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="
      grid gap-8
      lg:grid-cols-[14rem_minmax(0,42rem)]
    "
    >
      <aside>{props.steps}</aside>
      <section
        aria-labelledby="setup-step-title"
        className="rounded-md border bg-card p-5"
      >
        <div className="mb-6 flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <h2 id="setup-step-title" className="text-base font-semibold">{props.title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{props.description}</p>
          </div>
          {props.next}
        </div>
        {props.children}
      </section>
    </div>
  );
}
