'use client';

import type * as z from 'zod';
import type { FieldErrors } from './fieldProps';
import type { ActionResult } from '@/server/action';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';

/**
 * A form's own message for a field, given the server's reason (undefined for a client-side Zod failure) and
 * the server's detail entries (e.g. `nights`). Return undefined to fall back to "Check this field."
 */
export type ExplainField = (field: string, reason: string | undefined, detail: Record<string, string[]>) => string | undefined;

export type FormMessages = {
  explain?: ExplainField;
  /** fieldErrors entries that carry detail for a message rather than naming a field (e.g. `nights`). */
  detailKeys?: readonly string[];
  /** A form-level message from the server's field errors, instead of "Some fields need attention." */
  summary?: (fieldErrors: Record<string, string[]>) => string | undefined;
};

/** Turns a Zod failure or a failed ActionResult into translated per-field messages and a form-level message. */
function useFormErrors(messages: FormMessages) {
  const t = useTranslations('Forms');
  const detailKeys = new Set(messages.detailKeys);
  const fieldMessage = (field: string, reason?: string, detail: Record<string, string[]> = {}) =>
    messages.explain?.(field, reason, detail) ?? t('field_invalid');

  return {
    /** The form-level message for fields that need fixing. */
    fieldsMessage: () => t('error_fields'),
    fromZod(error: z.ZodError): FieldErrors {
      const fields: FieldErrors = {};
      for (const issue of error.issues) {
        // Nested fields (`pricing.percent`) report under their full path
        const field = issue.path.map(String).join('.');
        fields[field] ??= fieldMessage(field);
      }
      return fields;
    },
    fromResult(result: Extract<ActionResult<unknown>, { ok: false }>): { fields: FieldErrors; message: string } {
      const { code, fieldErrors = {} } = result.error;
      if (code === 'PLAN_LIMIT') {
        return { fields: {}, message: t('error_plan_limit') };
      }
      const fields: FieldErrors = {};
      for (const [field, reasons] of Object.entries(fieldErrors)) {
        if (!detailKeys.has(field)) {
          fields[field] = fieldMessage(field, reasons[0], fieldErrors);
        }
      }
      const summary = messages.summary?.(fieldErrors);
      if (summary) {
        return { fields, message: summary };
      }
      // Server messages are English; only codes and field reasons reach the UI
      const message = code === 'FORBIDDEN'
        ? t('error_forbidden')
        : code === 'VALIDATION_ERROR' || Object.keys(fields).length > 0
          ? t('error_fields')
          : code === 'TENANT_CHANGED'
            ? t('error_tenant_changed')
            : code === 'TENANT_SUSPENDED' ? t('error_suspended') : t('error_generic');
      return { fields, message };
    },
  };
}

/**
 * Submit flow for side-sheet forms: validate with the server's own Zod schema for instant feedback, then
 * call the action (the server validates again and has the final word).
 */
export function useActionForm<S extends z.ZodType>(
  schema: S,
  run: (input: z.output<S>) => Promise<ActionResult<unknown>>,
  onSuccess: (result: { data: unknown }) => void,
  messages: FormMessages = {},
) {
  const errors = useFormErrors(messages);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = (values: unknown) => {
    setMessage(null);
    const parsed = schema.safeParse(values);
    if (!parsed.success) {
      setFieldErrors(errors.fromZod(parsed.error));
      setMessage(errors.fieldsMessage());
      // To the first field to fix, in the form being sent (its button or a field of it has the focus), once
      // the errors are drawn: it may be scrolled out of sight
      const form = (document.activeElement as HTMLElement | null)?.closest('form');
      requestAnimationFrame(() => form?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setFieldErrors({});
    startTransition(async () => {
      const result = await run(parsed.data);
      if (result.ok) {
        onSuccess(result);
        return;
      }
      const failure = errors.fromResult(result);
      setFieldErrors(failure.fields);
      setMessage(failure.message);
    });
  };

  return { fieldErrors, message, pending, submit };
}
