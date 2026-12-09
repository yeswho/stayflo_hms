'use client';

import { useTranslations } from 'next-intl';
import { cn } from '@/utils/Helpers';

/** Monday first, as hotels plan weeks; values are 0 = Sunday … 6 = Saturday. */
const ORDER = [1, 2, 3, 4, 5, 6, 0];

/** Seven toggles for the nights of the week an edit applies to. */
export function WeekdayField(props: { id: string; value: number[]; onChange: (days: number[]) => void; error?: string }) {
  const t = useTranslations('RateGridPage');
  const tDates = useTranslations('Dates');
  const names = [tDates('weekday_sun'), tDates('weekday_mon'), tDates('weekday_tue'), tDates('weekday_wed'), tDates('weekday_thu'), tDates('weekday_fri'), tDates('weekday_sat')];
  const toggle = (day: number) =>
    props.onChange(props.value.includes(day) ? props.value.filter(d => d !== day) : [...props.value, day].sort());

  return (
    <fieldset aria-describedby={props.error ? `${props.id}-error` : undefined}>
      <legend className="mb-2 text-sm font-medium">{t('field_weekdays')}</legend>
      <div className="flex flex-wrap gap-1.5">
        {ORDER.map(day => (
          <label
            key={day}
            className={cn(`
              flex h-8 min-w-11 cursor-pointer items-center justify-center
              rounded-md border px-2 text-sm
              has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50
            `, props.value.includes(day)
              ? 'border-foreground bg-accent font-medium text-foreground'
              : `
                bg-card text-muted-foreground
                hover:text-foreground
              `)}
          >
            <input type="checkbox" className="sr-only" checked={props.value.includes(day)} onChange={() => toggle(day)} />
            {names[day]}
          </label>
        ))}
      </div>
      {props.error && (
        <p
          id={`${props.id}-error`}
          className="mt-1.5 text-xs text-destructive"
        >
          {props.error}
        </p>
      )}
    </fieldset>
  );
}
