'use client';

import type { ImportField, SplitName } from '../fields';
import { CircleAlert, TriangleAlert } from 'lucide-react';
import { useLocale } from 'next-intl';
import { formatMoney } from '@/utils/money';
import { useFieldWords } from './fieldWords';

/** A field's value as the import reads it: figures in the tabular face, prices in the property's currency. */
export function CellValue(props: { field: ImportField; value: unknown; currency: string | null }) {
  const words = useFieldWords();
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const { field, value } = props;
  if (value === null || value === undefined) {
    return <span className="text-muted-foreground">–</span>;
  }
  switch (field.type) {
    case 'name': {
      const name = value as SplitName;
      return (
        <>
          {name.first}
          {name.last && (
            <>
              <span aria-hidden="true" className="text-muted-foreground"> / </span>
              <span className="sr-only">, </span>
              {name.last}
            </>
          )}
        </>
      );
    }
    case 'money':
      return <span className="num">{formatMoney(BigInt(value as string), props.currency ?? 'NPR', locale)}</span>;
    case 'bool':
      return <>{value ? words.yes : words.no}</>;
    case 'list':
      return <>{(value as string[]).join(', ')}</>;
    case 'date':
    case 'int':
    case 'code':
      return <span className="num">{String(value)}</span>;
    default:
      return <>{String(value)}</>;
  }
}

/**
 * A cell with a problem: what the file holds, marked, with the reason on hover and for screen readers. An
 * error stops the row; a warning doesn't, and reads quieter.
 */
export function CellProblem(props: { raw: string; reason: string; warning?: boolean }) {
  const Icon = props.warning ? TriangleAlert : CircleAlert;
  return (
    <span
      title={props.reason}
      className={`
        inline-flex items-center gap-1
        ${props.warning
      ? `text-signal-warn`
      : `text-destructive`}
      `}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {props.raw || props.reason}
      {props.raw && <span className="sr-only">{` (${props.reason})`}</span>}
    </span>
  );
}
