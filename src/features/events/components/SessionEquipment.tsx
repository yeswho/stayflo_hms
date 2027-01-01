'use client';

import type { EquipmentBookingView, EquipmentItemView } from '../queries';
import { X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { selectClass } from '@/components/form/fieldProps';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/utils/Helpers';
import { MAX_SESSION_EQUIPMENT } from '../model';

type Line = { itemId: string; quantity: string };
type Free = { owned: number; free: number; others: EquipmentBookingView[] } | null;

/**
 * The shared equipment a session books (Unit 15.6, FR-28.6), under its row in the event form: each item with
 * how many, and how many are free at that time (owned, less what overlapping sessions of other events and
 * of this one book). Asking for more than is free is allowed while the event is open and warned; once it is
 * confirmed, saving is refused.
 */
export function SessionEquipment(props: {
  id: string;
  path: string;
  items: EquipmentItemView[];
  lines: Line[];
  errors: Record<string, string>;
  readOnly: boolean;
  freeOf: (itemId: string) => Free;
  onChange: (lines: Line[]) => void;
}) {
  const t = useTranslations('Events');
  const locale = useLocale();
  const nameOf = (item: EquipmentItemView) => (locale === 'ne' && item.nameNe ? item.nameNe : item.name);
  const used = new Set(props.lines.map(l => l.itemId));
  const choices = props.items.filter(i => i.isActive && !used.has(i.id));
  const update = (itemId: string, quantity: string) => props.onChange(props.lines.map(l => (l.itemId === itemId ? { ...l, quantity } : l)));

  if (props.readOnly && props.lines.length === 0) {
    return null;
  }
  return (
    <div className="flex flex-wrap items-start gap-x-6 gap-y-2 pl-1 text-sm">
      <span className="pt-2 text-xs text-muted-foreground" id={`${props.id}-equipment`}>{t('equipment_label')}</span>
      <ul className="contents" aria-labelledby={`${props.id}-equipment`}>
        {props.lines.map((line, k) => {
          const item = props.items.find(i => i.id === line.itemId);
          const free = props.freeOf(line.itemId);
          const wanted = Number(line.quantity) || 0;
          const short = free !== null && wanted > free.free;
          const lineError = props.errors[`${props.path}.${k}.quantity`] ?? props.errors[`${props.path}.${k}.itemId`];
          const inputId = `${props.id}-eq-${k}`;
          const name = item ? nameOf(item) : '';
          return (
            <li key={line.itemId} className="flex flex-col gap-1">
              <span className="flex items-center gap-2">
                <Label htmlFor={inputId} className="font-normal">{name}</Label>
                <Input
                  id={inputId}
                  className="h-8 w-16 text-right num"
                  inputMode="numeric"
                  value={line.quantity}
                  readOnly={props.readOnly}
                  aria-invalid={lineError ? true : undefined}
                  aria-describedby={`${inputId}-free`}
                  onChange={event => update(line.itemId, event.target.value)}
                />
                {!props.readOnly && (
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    aria-label={t('equipment_remove', { item: name })}
                    onClick={() => props.onChange(props.lines.filter(l => l.itemId !== line.itemId))}
                  >
                    <X aria-hidden="true" />
                  </Button>
                )}
              </span>
              <span
                id={`${inputId}-free`}
                className={cn('text-xs', short
                  ? `text-signal-warn`
                  : `text-muted-foreground`)}
              >
                {lineError ?? (free === null
                  ? ''
                  : short
                    ? t(free.others.length > 0 ? 'equipment_short_by' : 'equipment_short', { free: free.free, owned: free.owned, no: free.others[0]?.eventNo ?? '', count: free.others.length })
                    : t('equipment_free', { free: free.free, owned: free.owned }))}
              </span>
            </li>
          );
        })}
      </ul>
      {!props.readOnly && choices.length > 0 && props.lines.length < MAX_SESSION_EQUIPMENT && (
        <span className="flex items-center">
          <Label htmlFor={`${props.id}-eq-add`} className="sr-only">{t('equipment_add')}</Label>
          <select
            id={`${props.id}-eq-add`}
            className={cn(selectClass, `
              h-8 w-auto min-w-40 text-muted-foreground
            `)}
            value=""
            onChange={(event) => {
              if (event.target.value) {
                props.onChange([...props.lines, { itemId: event.target.value, quantity: '1' }]);
                const next = props.lines.length;
                requestAnimationFrame(() => document.getElementById(`${props.id}-eq-${next}`)?.focus());
              }
            }}
          >
            <option value="">{t('equipment_add')}</option>
            {choices.map(i => <option key={i.id} value={i.id}>{t('equipment_option', { item: nameOf(i), owned: i.quantity })}</option>)}
          </select>
        </span>
      )}
    </div>
  );
}
