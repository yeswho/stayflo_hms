import type { ImportBatchView } from '../queries';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect } from 'react';
import { useRouter } from '@/libs/I18nNavigation';

/** Words the imports pages share: kinds, statuses, sizes and times, in the user's language. */
export function useImportWords(timezone: string) {
  const t = useTranslations('Imports');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const tag = locale === 'ne' ? 'ne-NP' : 'en-GB';
  // Literal keys, so the i18n check sees every one
  const entities = { rooms: t('entity_rooms'), guests: t('entity_guests'), reservations: t('entity_reservations'), menu_items: t('entity_menu_items') };
  const statuses: Record<ImportBatchView['status'], string> = {
    uploaded: t('status_uploaded'),
    parsing: t('status_parsing'),
    parsed: t('status_parsed'),
    validating: t('status_validating'),
    validated: t('status_validated'),
    committing: t('status_committing'),
    committed: t('status_committed'),
    rolling_back: t('status_rolling_back'),
    rolled_back: t('status_rolled_back'),
    failed: t('status_failed'),
    discarded: t('status_discarded'),
  };
  const number = new Intl.NumberFormat(tag);
  return {
    entity: (entity: ImportBatchView['entity']) => entities[entity],
    status: (status: ImportBatchView['status']) => statuses[status],
    count: (n: number) => number.format(n),
    /** 812 B, 48 KB, 3.4 MB: one decimal from a megabyte up. */
    size: (bytes: number) => bytes < 1024
      ? t('size_bytes', { value: number.format(bytes) })
      : bytes < 1024 * 1024
        ? t('size_kb', { value: number.format(Math.round(bytes / 1024)) })
        : t('size_mb', { value: new Intl.NumberFormat(tag, { maximumFractionDigits: 1 }).format(bytes / (1024 * 1024)) }),
    time: (iso: string) => new Intl.DateTimeFormat(tag, { timeZone: timezone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)),
  };
}

/** Batches the engine is still working on by itself: the page reloads its data until they move on. */
/** The worker has the batch: reading its file or checking its rows. */
export const isWorking = (status: ImportBatchView['status']) => ['uploaded', 'parsing', 'validating', 'committing', 'rolling_back'].includes(status);

/** Refreshes the server data every two seconds while `active`, so a batch's new status appears by itself. */
export function useRefreshWhile(active: boolean) {
  const router = useRouter();
  useEffect(() => {
    if (!active) {
      return undefined;
    }
    const timer = window.setInterval(() => router.refresh(), 2_000);
    return () => window.clearInterval(timer);
  }, [active, router]);
}
