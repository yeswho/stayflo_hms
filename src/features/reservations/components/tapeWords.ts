import type { TapeRoom, TapeStay } from '../tape';
import { useTranslations } from 'next-intl';

/** The tape chart's words for housekeeping and reservation status, shared by the chart and the list. */
export function useTapeWords() {
  const t = useTranslations('TapeChart');
  // Literal keys, so the i18n check sees every one
  const hk: Record<TapeRoom['hkStatus'], string> = { clean: t('hk_clean'), dirty: t('hk_dirty'), inspected: t('hk_inspected'), pickup: t('hk_pickup') };
  const status: Record<TapeStay['status'], string> = {
    confirmed: t('status_confirmed'),
    checked_in: t('status_checked_in'),
    checked_out: t('status_checked_out'),
    cancelled: t('status_cancelled'),
    no_show: t('status_no_show'),
  };
  return { hk, status };
}
