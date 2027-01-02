import type { Metadata } from 'next';
import type { TapeView } from '@/features/reservations/components/TapeToolbar';
import type { TapeWindow } from '@/features/reservations/tape';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageGuide } from '@/components/PageGuide';
import { PageHeader } from '@/components/PageHeader';
import { assignRoom, autoAssignRooms, modifyReservation, previewModification, unassignRoom } from '@/features/reservations/actions';
import { TapeChart } from '@/features/reservations/components/TapeChart';
import { TapeList } from '@/features/reservations/components/TapeList';
import { TapeToolbar } from '@/features/reservations/components/TapeToolbar';
import { getTapeChart } from '@/features/reservations/queries';
import { TAPE_SOURCES, TAPE_WINDOWS } from '@/features/reservations/tape';
import { can } from '@/server/rbac';
import { requireTenantPage } from '@/server/tenant';
import { addDays } from '@/utils/BusinessDate';

type TapeChartPageProps = {
  params: Promise<{ locale: string; propertySlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata(props: TapeChartPageProps): Promise<Metadata> {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'TapeChart' });

  return { title: t('title_bar') };
}

/** A real calendar date `YYYY-MM-DD`, or null. */
function validDate(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return null;
  }
  try {
    return addDays(value, 0) === value ? value : null;
  } catch {
    return null;
  }
}

/**
 * Rooms × nights (Units 2.5–2.6, FR-7.1–7.3). Anyone who can read reservations; moving needs room.assign,
 * changing dates reservation.modify. `?start=&days=7|14|31&view=list&source=ota|direct|…` (the source filter, Unit 9.5).
 */
export default async function TapeChartPage(props: TapeChartPageProps) {
  const { locale, propertySlug } = await props.params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'TapeChart' });
  const ctx = await requireTenantPage(propertySlug);
  if (!can(ctx, 'reservation.read')) {
    notFound();
  }
  const query = await props.searchParams;
  const start = validDate(query.start) ?? ctx.businessDate;
  const days = (TAPE_WINDOWS.find(d => String(d) === query.days) ?? 14) as TapeWindow;
  const view: TapeView = query.view === 'list' ? 'list' : 'chart';
  const source = TAPE_SOURCES.find(s => s === query.source) ?? null;
  const chart = await getTapeChart(ctx, start, days);

  return (
    <>
      <PageHeader help={<PageGuide page="tapeChart" />} title={t('title_bar')} description={t('title_bar_description')} />
      <TapeToolbar propertySlug={ctx.propertySlug} start={start} days={days} view={view} businessDate={ctx.businessDate} source={source} />
      {view === 'chart'
        ? (
            <TapeChart
              chart={chart}
              property={{ propertySlug: ctx.propertySlug, propertyId: ctx.propertyId }}
              calendar={ctx.fiscalCalendar}
              currency={ctx.currency}
              source={source}
              tools={{
                can: { assign: can(ctx, 'room.assign'), modify: can(ctx, 'reservation.modify'), block: can(ctx, 'room.block') },
                assign: assignRoom,
                unassign: unassignRoom,
                autoAssign: autoAssignRooms,
                modify: modifyReservation,
                preview: previewModification,
              }}
            />
          )
        : <TapeList chart={chart} propertySlug={ctx.propertySlug} source={source} />}
    </>
  );
}
