'use client';

import type { ActionCall, ActionResult } from '@/server/action';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { useRouter } from '@/libs/I18nNavigation';

type SetPropertyActive = (call: ActionCall<'org'>) => Promise<ActionResult<{ id: string; active: boolean }>>;

/** Deactivate or reactivate a property from the properties page (org admins only). */
export function PropertyActiveToggle(props: {
  propertyId: string;
  propertyName: string;
  isActive: boolean;
  setPropertyActive: SetPropertyActive;
}) {
  const t = useTranslations('PropertiesPage');
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);

  // Deactivating asks for a second click; reactivating doesn't
  const [confirming, setConfirming] = useState(false);

  const toggle = () => {
    if (props.isActive && !confirming) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    setFailed(false);
    startTransition(async () => {
      const result = await props.setPropertyActive({ input: { propertyId: props.propertyId, active: !props.isActive } });
      if (result.ok) {
        router.refresh();
      } else {
        setFailed(true);
      }
    });
  };

  return (
    <span className="inline-flex items-center gap-2">
      {confirming && <span className="text-xs text-muted-foreground">{t('deactivate_confirm', { name: props.propertyName })}</span>}
      <Button type="button" size="sm" variant={confirming ? 'destructive' : 'outline'} disabled={pending} onClick={toggle}>
        {confirming ? t('deactivate_confirm_button') : props.isActive ? t('deactivate') : t('reactivate')}
      </Button>
      {confirming && (
        <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(false)}>
          {t('cancel')}
        </Button>
      )}
      {failed && <span role="status" className="text-xs text-destructive">{t('toggle_failed')}</span>}
    </span>
  );
}
