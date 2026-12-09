'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Field } from '@/components/form/Field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/** A read-only value with a Copy button, e.g. the notification URL to paste into Fonepay's portal. */
export function CopyField(props: { id: string; label: string; hint: string; value: string }) {
  const t = useTranslations('Gateways');
  const [copied, setCopied] = useState(false);
  return (
    <Field id={props.id} label={props.label} hint={props.hint}>
      <div className="flex gap-2">
        <Input id={props.id} readOnly value={props.value} className="num" aria-describedby={`${props.id}-hint`} onFocus={event => event.currentTarget.select()} />
        <Button
          type="button"
          variant="outline"
          onClick={async () => {
            await navigator.clipboard.writeText(props.value);
            setCopied(true);
          }}
        >
          {copied ? t('copied') : t('copy')}
        </Button>
      </div>
    </Field>
  );
}
