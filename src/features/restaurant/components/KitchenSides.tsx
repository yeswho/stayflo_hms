'use client';

import { useTranslations } from 'next-intl';
import { useSyncExternalStore } from 'react';
import { cn } from '@/utils/Helpers';

// The kitchen screen's two sides (Unit 14.4, FR-27.4): room service and the catering of events. Each device
// remembers its side (a kitchen tablet stays on what its cooks make); the other side shows how much is
// waiting there, so nothing is missed. Only the side shown is rendered, so only it refreshes and chimes.

type Side = 'room_service' | 'catering';
const STORAGE_KEY = 'stayflo.kitchen.side';

// The side as stored on this device; other tabs' changes arrive as `storage` events, this tab's directly
const listeners = new Set<() => void>();
function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}
const stored = (): Side => (window.localStorage.getItem(STORAGE_KEY) === 'catering' ? 'catering' : 'room_service');

export function KitchenSides(props: { waiting: Record<Side, number>; roomService: React.ReactNode; catering: React.ReactNode }) {
  const t = useTranslations('KitchenPage');
  const side = useSyncExternalStore(subscribe, stored, () => 'room_service');

  const choose = (next: Side) => {
    window.localStorage.setItem(STORAGE_KEY, next);
    listeners.forEach(listener => listener());
  };

  return (
    <>
      <div
        role="group"
        aria-label={t('side_label')}
        className="mb-5 inline-flex rounded-md border bg-card p-0.5"
      >
        {(['room_service', 'catering'] as const).map(option => (
          <button
            key={option}
            type="button"
            aria-pressed={side === option}
            onClick={() => choose(option)}
            className={cn(
              `
                flex min-h-10 items-center gap-2 rounded-sm px-4 py-2 text-sm
                font-medium outline-none
                focus-visible:ring-2 focus-visible:ring-ring
              `,
              side === option
                ? 'bg-primary text-primary-foreground'
                : `
                  text-muted-foreground
                  hover:text-foreground
                `,
            )}
          >
            {t(`side_${option}`)}
            {side !== option && props.waiting[option] > 0 && (
              <span className="rounded-sm border px-1.5 num text-xs">{t('side_waiting', { count: props.waiting[option] })}</span>
            )}
          </button>
        ))}
      </div>
      {side === 'room_service' ? props.roomService : props.catering}
    </>
  );
}
