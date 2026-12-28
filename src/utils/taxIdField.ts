import type { z } from 'zod';
import type { TaxIdKind } from './markets';
import { taxIdError } from './markets';

/**
 * The form's schema with the market's tax ID rule on one field (Unit 8.1), so a short PAN or a GSTIN
 * with a bad check character is caught before anything is sent. The server checks it again.
 */
export function withTaxIdCheck<S extends z.ZodType>(schema: S, field: string, kind: TaxIdKind): S {
  return schema.superRefine((value, issues) => {
    const id = (value as Record<string, unknown>)[field];
    const problem = typeof id === 'string' ? taxIdError(kind, id) : null;
    if (problem) {
      issues.addIssue({ code: 'custom', path: [field], message: problem });
    }
  }) as S;
}
