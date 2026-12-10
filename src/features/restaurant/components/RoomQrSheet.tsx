'use client';

import type { RoomQrView } from '../queries';
import type { PropertyAction, PropertyRef } from './types';
import { useTranslations } from 'next-intl';
import { useEffect, useState, useTransition } from 'react';
import { QrCode } from '@/components/qr/QrCode';
import { Button } from '@/components/ui/button';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';

type Props = {
  property: PropertyRef;
  propertyName: string;
  rooms: RoomQrView[];
  /** The guest menu's address without the token, e.g. https://app.stayflo.com/r/ */
  menuUrlBase: string;
  /** What the printed card tells the guest, in English and Nepali whatever the staff member's language. */
  scanLine: { en: string; ne: string };
  rotate: PropertyAction;
};

/**
 * The room QR sheet (FR-20.3, Unit 5.3): one card per active room, printed all together or one at a time.
 * Replacing a code is the only change, and it is confirmed in place because the printed card stops working.
 */
export function RoomQrSheet(props: Props & { onChanged: () => void }) {
  const t = useTranslations('RoomQrPage');
  const tForms = useTranslations('Forms');
  // The one card to print; null prints every card
  const [only, setOnly] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, startBusy] = useTransition();

  // Print after the render that hides the other cards, then show them all again
  useEffect(() => {
    if (!printing) {
      return undefined;
    }
    const reset = () => {
      setOnly(null);
      setPrinting(false);
    };
    window.addEventListener('afterprint', reset, { once: true });
    window.print();
    return () => window.removeEventListener('afterprint', reset);
  }, [printing]);

  const print = (roomId: string | null) => {
    setOnly(roomId);
    setPrinting(true);
  };

  const replace = (target: RoomQrView) => {
    setNotice(null);
    setError(null);
    startBusy(async () => {
      const result = await props.rotate({ ...props.property, input: { roomId: target.roomId } });
      setConfirming(null);
      if (result.ok) {
        setNotice(t('notice_replaced', { number: target.number }));
        props.onChanged();
        return;
      }
      setError(result.error.code === 'FORBIDDEN' ? tForms('error_forbidden') : tForms('error_generic'));
    });
  };

  if (props.rooms.length === 0) {
    return (
      <div className="rounded-md border border-dashed bg-card px-5 py-8 text-sm">
        <p className="font-medium">{t('empty_title')}</p>
        <p className="mt-1 text-muted-foreground">{t('empty_body')}</p>
      </div>
    );
  }

  return (
    <div>
      <div className="
        mb-4 flex flex-wrap items-center justify-between gap-3
        print:hidden
      "
      >
        <p className="text-sm text-muted-foreground">{t('room_count', { count: props.rooms.length })}</p>
        <Button size="sm" onClick={() => print(null)}>{t('print_all')}</Button>
      </div>
      <p
        role="status"
        className={notice
          ? `
            mb-4 text-sm
            print:hidden
          `
          : `sr-only`}
      >
        {notice}
      </p>
      {error && (
        <p
          role="alert"
          className="
            mb-4 text-sm text-destructive
            print:hidden
          "
        >
          {error}
        </p>
      )}
      <ul
        aria-label={t('cards_label')}
        className="
          grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-4
          print:grid-cols-2 print:gap-6
        "
      >
        {props.rooms.map(room => (
          <li
            key={room.roomId}
            className={cn('break-inside-avoid', only !== null && only !== room.roomId && `
              print:hidden
            `)}
          >
            <article
              aria-labelledby={`qr-${room.roomId}`}
              className="
                rounded-md border bg-card
                print:border-foreground
              "
            >
              <div className="
                flex flex-col items-center gap-2 px-4 pt-5 pb-4 text-center
              "
              >
                <p className="
                  text-xs text-muted-foreground
                  print:text-foreground
                "
                >
                  {props.propertyName}
                </p>
                <h2
                  id={`qr-${room.roomId}`}
                  className="num text-2xl font-semibold"
                >
                  {room.number}
                </h2>
                <p className="
                  -mt-2 text-xs text-muted-foreground
                  print:hidden
                "
                >
                  {room.roomTypeName}
                </p>
                <QrCode
                  value={`${props.menuUrlBase}${room.token}`}
                  label={t('qr_label', { number: room.number })}
                  className="
                    size-40
                    print:size-48
                  "
                />
                <p className="text-xs">{props.scanLine.en}</p>
                <p lang="ne" className="text-xs">{props.scanLine.ne}</p>
              </div>
              <div className="
                flex flex-wrap items-center justify-end gap-1 border-t px-2
                py-1.5
                print:hidden
              "
              >
                {confirming === room.roomId
                  ? (
                      <div
                        role="group"
                        aria-label={t('confirm_label', { number: room.number })}
                        className="w-full space-y-2 py-1"
                      >
                        <p className="text-xs">{t('confirm_body')}</p>
                        <div className="flex gap-2">
                          <Button size="sm" variant="destructive" disabled={busy} onClick={() => replace(room)}>{t('replace_confirm')}</Button>
                          <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>{t('keep')}</Button>
                        </div>
                      </div>
                    )
                  : (
                      <>
                        <Button size="sm" variant="ghost" aria-label={t('print_one_label', { number: room.number })} onClick={() => print(room.roomId)}>{t('print')}</Button>
                        <Button size="sm" variant="ghost" aria-label={t('replace_label', { number: room.number })} onClick={() => setConfirming(room.roomId)}>{t('replace')}</Button>
                      </>
                    )}
              </div>
            </article>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The sheet, reloading the page's server data after a code is replaced. */
export function RoomQrManager(props: Props) {
  const router = useRouter();
  return <RoomQrSheet {...props} onChanged={() => router.refresh()} />;
}
