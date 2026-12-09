'use client';

import type { FiscalCalendar } from '@/utils/fiscal-year';
import { useLocale, useTranslations } from 'next-intl';
import { Field } from '@/components/form/Field';
import { describedBy } from '@/components/form/fieldProps';
import { Input } from '@/components/ui/input';
import { adToBs, formatBs, isAdInBsRange } from '@/utils/nepali-date';

/** First and last night of an edit, limited to the business date … horizon, with BS dates under them. */
export function NightRangeFields(props: {
  idPrefix: string;
  from: string;
  to: string;
  onChange: (range: { from: string; to: string }) => void;
  businessDate: string;
  horizonEnd: string;
  calendar: FiscalCalendar;
  errors: { from?: string; to?: string };
}) {
  const t = useTranslations('RateGridPage');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const bsHint = (date: string) => {
    try {
      return props.calendar === 'nepal' && isAdInBsRange(date) ? formatBs(adToBs(date), { locale }) : undefined;
    } catch {
      return undefined;
    }
  };
  const fromId = `${props.idPrefix}-from`;
  const toId = `${props.idPrefix}-to`;

  return (
    <div className="grid grid-cols-2 gap-3">
      <Field id={fromId} label={t('field_from')} hint={bsHint(props.from)} error={props.errors.from}>
        <Input
          id={fromId}
          type="date"
          className="num"
          min={props.businessDate}
          max={props.horizonEnd}
          value={props.from}
          // Keep the range valid while typing: move the end along when the start passes it
          onChange={event => props.onChange({ from: event.target.value, to: event.target.value && props.to < event.target.value ? event.target.value : props.to })}
          {...describedBy(fromId, props.errors.from, Boolean(bsHint(props.from)))}
        />
      </Field>
      <Field id={toId} label={t('field_to')} hint={bsHint(props.to)} error={props.errors.to}>
        <Input
          id={toId}
          type="date"
          className="num"
          min={props.from || props.businessDate}
          max={props.horizonEnd}
          value={props.to}
          onChange={event => props.onChange({ from: props.from, to: event.target.value })}
          {...describedBy(toId, props.errors.to, Boolean(bsHint(props.to)))}
        />
      </Field>
    </div>
  );
}
