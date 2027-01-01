'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '@/components/ui/button';

export type OpenReceipt = (propertySlug: string, key: string) => Promise<string | null>;

/** Opens a stored receipt or bill photo in a new tab through a one-minute link (Unit 15.2). */
export function ReceiptButton(props: { propertySlug: string; storageKey: string; open: OpenReceipt; label: string }) {
  const t = useTranslations('Expenses');
  const [opening, setOpening] = useState(false);
  const [failed, setFailed] = useState(false);
  const view = async () => {
    setOpening(true);
    setFailed(false);
    const url = await props.open(props.propertySlug, props.storageKey);
    setOpening(false);
    if (url) {
      window.open(url, '_blank', 'noopener');
    } else {
      setFailed(true);
    }
  };
  return (
    <span className="inline-flex flex-col gap-1">
      <Button type="button" size="sm" variant="outline" pending={opening} onClick={view}>{props.label}</Button>
      {failed && <span role="alert" className="text-xs text-destructive">{t('receipt_unavailable')}</span>}
    </span>
  );
}
