'use client';

import type { AuditRunView } from '../queries';
import type { ActionCall, ActionResult } from '@/server/action';
import { FileSpreadsheet } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { useRouter } from '@/libs/I18nNavigation';
import { formatAd } from '@/utils/nepali-date';

type PropertyAction = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;

/**
 * The closed day's night audit report: one Excel file with the day's figures, every room in house (guest, who
 * booked it, plan, the night's rate, days to check-out, balance), revenue, payments and tax. The file is made by
 * its own job after the audit, so the page looks again until it is ready; a failed file, or one never made
 * because storage was off, can be made again.
 */
export function NightAuditReport(props: {
  businessDate: string;
  report: AuditRunView['report'];
  property: { propertySlug: string; propertyId: string };
  actions: { download: PropertyAction; remake: PropertyAction };
  /** How often to look again while the file is made, in ms. */
  pollMs?: number;
}) {
  const t = useTranslations('NightAudit');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [busy, startBusy] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const { report, actions } = props;
  const preparing = report?.status === 'pending';
  const pollMs = props.pollMs ?? 2000;

  useEffect(() => {
    if (!preparing) {
      return;
    }
    const timer = setInterval(() => router.refresh(), pollMs);
    return () => clearInterval(timer);
  }, [preparing, pollMs, router]);

  const download = (exportId: string) => {
    setError(null);
    startBusy(async () => {
      const result = await actions.download({ ...props.property, input: { exportId }, idempotencyKey: crypto.randomUUID() });
      if (result.ok) {
        window.location.assign((result.data as { url: string }).url);
      } else {
        setError(t('report_error'));
      }
    });
  };
  const remake = () => {
    setError(null);
    startBusy(async () => {
      const result = await actions.remake({ ...props.property, input: { date: props.businessDate, locale }, idempotencyKey: crypto.randomUUID() });
      if (!result.ok) {
        setError(result.error.fieldErrors?.format?.[0] === 'storage' ? t('report_storage') : t('report_error'));
      }
      router.refresh();
    });
  };

  return (
    <section aria-labelledby="audit-report" className="space-y-2">
      <div className="
        flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border bg-card
        px-4 py-3 text-sm
      "
      >
        <FileSpreadsheet
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground"
        />
        <div className="min-w-0 flex-1">
          <h2 id="audit-report" className="font-medium">{t('report_title', { date: formatAd(props.businessDate, locale) })}</h2>
          <p role="status" className="text-muted-foreground">
            {preparing ? t('report_preparing') : report?.status === 'failed' ? t('report_failed') : t('report_description')}
          </p>
        </div>
        {report?.status === 'succeeded' && (
          <Button type="button" size="sm" pending={busy} onClick={() => download(report.id)}>{t('report_download')}</Button>
        )}
        {(report === null || report.status === 'failed') && (
          <Button type="button" size="sm" variant="outline" pending={busy} onClick={remake}>{t('report_make')}</Button>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  );
}
