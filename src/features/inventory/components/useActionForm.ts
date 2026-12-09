'use client';

import type * as z from 'zod';
import type { ExplainField } from '@/components/form/useActionForm';
import type { ActionResult } from '@/server/action';
import { useTranslations } from 'next-intl';
import { useActionForm as useSharedActionForm } from '@/components/form/useActionForm';

export type { ExplainField } from '@/components/form/useActionForm';

/** The message for an invalid value, per form field (RoomsPage.invalid_*). */
const INVALID = {
  code: 'invalid_code',
  number: 'invalid_number',
  name: 'invalid_name',
  maxOccupancy: 'invalid_maxOccupancy',
  baseOccupancy: 'invalid_baseOccupancy',
  maxAdults: 'invalid_maxAdults',
  maxChildren: 'invalid_maxChildren',
  sort: 'invalid_sort',
  roomTypeId: 'invalid_roomTypeId',
  prefix: 'invalid_prefix',
  from: 'invalid_from',
  to: 'invalid_to',
} as const;

/** The shared form flow with the room and inventory messages; a form's own `explain` comes first. */
export function useActionForm<S extends z.ZodType>(
  schema: S,
  run: (input: z.output<S>) => Promise<ActionResult<unknown>>,
  onSuccess: (result: { data: unknown }) => void,
  explain?: ExplainField,
) {
  const t = useTranslations('RoomsPage');

  return useSharedActionForm(schema, run, onSuccess, {
    detailKeys: ['taken', 'nights', 'horizon'],
    explain: (field, reason, detail) => {
      const own = explain?.(field, reason, detail);
      if (own) {
        return own;
      }
      if (reason === 'taken') {
        return t(field === 'code' ? 'error_code_taken' : 'error_number_taken');
      }
      if (reason === 'inactive') {
        return t('error_type_inactive');
      }
      const key = INVALID[field as keyof typeof INVALID];
      return key ? t(key) : undefined;
    },
    summary: fieldErrors => (fieldErrors.taken ? t('error_numbers_taken', { numbers: fieldErrors.taken.join(', ') }) : undefined),
  });
}
