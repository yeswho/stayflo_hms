// aria and class helpers for form controls built from shadcn primitives (kept out of component files for fast refresh).

export type FieldErrors = Record<string, string>;

/** aria props tying a control to its error, or else its hint. */
export function describedBy(id: string, error: string | undefined, hasHint = false) {
  return {
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? `${id}-error` : hasHint ? `${id}-hint` : undefined,
  } as const;
}

export const selectClass = `
  h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm
  outline-none
  focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50
  disabled:opacity-50
  aria-invalid:border-destructive
`;

export const textareaClass = `
  min-h-20 w-full rounded-md border border-input bg-transparent px-3 py-2 text-sm
  outline-none
  focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50
  aria-invalid:border-destructive
`;
