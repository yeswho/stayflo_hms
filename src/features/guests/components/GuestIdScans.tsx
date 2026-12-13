'use client';

import type { GuestIdScanActions } from './types';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { describedBy } from '@/components/form/fieldProps';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MAX_GUEST_ID_SCANS } from '../model';

export type Scan = { key: string; name: string | null };

const ACCEPT = 'image/jpeg,image/png,image/webp,application/pdf';

/**
 * The ID scans on a guest profile (PII). New files go straight from the browser to the bucket through a
 * signed link; the profile keeps only their references, saved with the form. Saved scans open through the
 * audited `openGuestIdScan`. Without storage the section says so rather than disappearing.
 */
export function GuestIdScans(props: {
  guestId: string | null;
  scans: Scan[];
  onChange: (next: Scan[]) => void;
  actions: GuestIdScanActions;
  error?: string;
  /** Uploads in flight: the form waits for them before saving. */
  onBusy: (busy: boolean) => void;
}) {
  const t = useTranslations('Guests');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [openError, setOpenError] = useState(false);
  const { upload, open } = props.actions;

  const add = async (files: FileList | null) => {
    if (!files || !upload) {
      return;
    }
    setUploadError(null);
    setUploading(true);
    props.onBusy(true);
    const added: Scan[] = [];
    for (const file of Array.from(files).slice(0, MAX_GUEST_ID_SCANS - props.scans.length)) {
      const target = await upload({ contentType: file.type, bytes: file.size });
      const sent = target && (await fetch(target.url, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file }).catch(() => null))?.ok;
      if (target && sent) {
        added.push({ key: target.key, name: file.name });
      } else {
        setUploadError(t('scan_failed', { name: file.name }));
      }
    }
    props.onChange([...props.scans, ...added]);
    setUploading(false);
    props.onBusy(false);
  };

  const view = async (key: string) => {
    if (!props.guestId) {
      return;
    }
    // Opened before the await so the browser doesn't treat it as a pop-up
    const tab = window.open('', '_blank');
    setOpening(key);
    setOpenError(false);
    const result = await open({ input: { id: props.guestId, key } });
    setOpening(null);
    if (result.ok && tab) {
      tab.location.href = (result.data as { url: string }).url;
    } else {
      tab?.close();
      setOpenError(true);
    }
  };

  const error = uploadError ?? props.error;
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">{t('scans_heading')}</p>
      {!upload && (
        <p
          role="note"
          className="
            rounded-md border border-signal-warn/40 bg-signal-warn/10 px-3 py-2
            text-sm
          "
        >
          {t('scans_storage_off')}
        </p>
      )}
      {props.scans.length > 0 && (
        <ul className="divide-y rounded-md border bg-card text-sm">
          {props.scans.map((scan, index) => {
            // A scan saved before this form opened can be viewed; one just uploaded is the user's own file
            const saved = scan.name === null;
            return (
              <li
                key={scan.key}
                className="flex items-center justify-between gap-3 px-3 py-1.5"
              >
                <span className="truncate">{scan.name ?? t('scan_number', { number: index + 1 })}</span>
                <span className="flex shrink-0 gap-1">
                  {saved && props.guestId && (
                    <Button type="button" variant="ghost" size="sm" pending={opening === scan.key} onClick={() => void view(scan.key)}>
                      {opening === scan.key ? t('scan_opening') : t('scan_view')}
                    </Button>
                  )}
                  <Button type="button" variant="ghost" size="sm" onClick={() => props.onChange(props.scans.filter(s => s.key !== scan.key))}>{t('scan_remove')}</Button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {openError && <p role="alert" className="text-xs text-destructive">{t('scan_open_failed')}</p>}
      {upload && props.scans.length < MAX_GUEST_ID_SCANS && (
        <Field id="g-scan" label={t('scan_add')} hint={uploading ? t('scan_uploading') : t('scan_hint')} error={error}>
          <Input
            id="g-scan"
            type="file"
            multiple
            accept={ACCEPT}
            disabled={uploading}
            onChange={(event) => {
              void add(event.target.files);
              event.target.value = '';
            }}
            {...describedBy('g-scan', error, true)}
          />
        </Field>
      )}
    </div>
  );
}
