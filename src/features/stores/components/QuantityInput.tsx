'use client';

import { Input } from '@/components/ui/input';
import { cn } from '@/utils/Helpers';

/**
 * A quantity box with its unit inside it, on the right: lines of one list can hold items in different
 * units (kg, litres, pieces), so the unit belongs to the line, not to a column heading. The unit is also
 * in the box's accessible name (`label`), since a heading shows only on the first line.
 */
export function QuantityInput(props: {
  id: string;
  label: string;
  unit: string | null;
  value: string;
  onChange: (value: string) => void;
  invalid?: boolean;
  describedBy?: string;
  readOnly?: boolean;
}) {
  return (
    <div className="relative">
      <Input
        id={props.id}
        inputMode="decimal"
        aria-label={props.label}
        className={cn('num', props.unit && `pr-14`)}
        value={props.value}
        readOnly={props.readOnly}
        aria-invalid={props.invalid ? true : undefined}
        aria-describedby={props.describedBy}
        onChange={e => props.onChange(e.target.value)}
      />
      {props.unit && (
        <span
          aria-hidden="true"
          className="
            pointer-events-none absolute inset-y-0 right-3 flex items-center
            text-xs text-muted-foreground
          "
        >
          {props.unit}
        </span>
      )}
    </div>
  );
}
