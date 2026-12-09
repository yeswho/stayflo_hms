'use client';

import type { RegistrationView } from '../queries';
import type { PropertyAction, PropertyRef } from './types';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';

function Row(props: { label: string; children: React.ReactNode }) {
  return (
    <div className="
      grid grid-cols-[9rem_1fr] gap-3 border-b px-4 py-2.5 text-sm
      max-sm:grid-cols-1 max-sm:gap-0.5
    "
    >
      <dt className="text-muted-foreground">{props.label}</dt>
      <dd>{props.children}</dd>
    </div>
  );
}

/**
 * What the guest declared at check-in (FR-8.2), on the reservation page. ID scans open in a new tab for
 * someone with `guest.pii.read`, through an audited action that returns a one-minute link.
 */
export function RegistrationPanel(props: {
  reservationId: string;
  registration: RegistrationView;
  property: PropertyRef;
  timezone: string;
  openScan: PropertyAction;
}) {
  const t = useTranslations('FrontDesk');
  const locale = useLocale() === 'ne' ? 'ne-NP' : 'en-GB';
  const [error, setError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const r = props.registration;
  const time = (iso: string) => new Intl.DateTimeFormat(locale, { timeZone: props.timezone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
  const value = (text: string | null) => text ?? (
    <span className="text-muted-foreground">
      –
    </span>
  );

  const open = async (key: string) => {
    setError(null);
    setOpening(key);
    // Open the tab now, while the click still counts as the user's, and point it at the link once signed
    const tab = window.open('', '_blank');
    const result = await props.openScan({ ...props.property, input: { reservationId: props.reservationId, key }, idempotencyKey: crypto.randomUUID() });
    setOpening(null);
    if (result.ok && tab) {
      tab.opener = null;
      tab.location.href = (result.data as { url: string }).url;
    } else {
      tab?.close();
      setError(t('scan_open_failed'));
    }
  };

  return (
    <section aria-labelledby="r-registration" className="mt-8 space-y-2">
      <h2 id="r-registration" className="text-sm font-medium">{t('registration_heading')}</h2>
      <dl className="rounded-md border bg-card">
        <Row label={t('checked_in_at')}>{r.checkedInAt ? <span className="num">{time(r.checkedInAt)}</span> : value(null)}</Row>
        {r.checkedOutAt && (
          <Row label={t('checked_out_at')}>
            <span className="num">
              {time(r.checkedOutAt)}
            </span>
          </Row>
        )}
        <Row label={t('purpose')}>{value(r.purposeOfVisit)}</Row>
        <Row label={t('arrived_from')}>{value(r.arrivedFrom)}</Row>
        <Row label={t('next_destination')}>{value(r.nextDestination)}</Row>
        <Row label={t('card_heading')}>
          {r.signedAt
            ? t('card_signed_at', { time: time(r.signedAt) })
            : (
                <span className="text-muted-foreground">
                  {t('card_not_signed')}
                </span>
              )}
        </Row>
        <div className="
          grid grid-cols-[9rem_1fr] gap-3 px-4 py-2.5 text-sm
          max-sm:grid-cols-1 max-sm:gap-0.5
        "
        >
          <dt className="text-muted-foreground">{t('scans_heading')}</dt>
          <dd>
            {r.scanCount === 0 && <span className="text-muted-foreground">{t('scans_none')}</span>}
            {r.scanCount > 0 && r.scanKeys.length === 0 && t('scans_count', { count: r.scanCount })}
            {r.scanKeys.length > 0 && (
              <span className="flex flex-wrap gap-1">
                {r.scanKeys.map((key, i) => (
                  <Button key={key} type="button" variant="outline" size="sm" disabled={opening !== null} onClick={() => void open(key)}>
                    {opening === key ? t('scan_opening') : t('scan_open', { number: i + 1 })}
                  </Button>
                ))}
              </span>
            )}
            {error && <p role="alert" className="mt-1 text-xs text-destructive">{error}</p>}
          </dd>
        </div>
      </dl>
    </section>
  );
}
