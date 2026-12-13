'use client';

import { Label } from '@/components/ui/label';

/** A labelled control with its hint or error underneath. The error is announced with the control. `required` marks the label. */
export function Field(props: { id: string; label: string; hint?: string; error?: string; required?: boolean; className?: string; children: React.ReactNode }) {
  return (
    <div className={props.className ?? 'space-y-1.5'}>
      <Label htmlFor={props.id}>
        {props.label}
        {/* The control carries aria-required; the mark is for sighted users */}
        {props.required && (
          <span
            aria-hidden="true"
            className="-ml-1 text-destructive"
          >
            *
          </span>
        )}
      </Label>
      {props.children}
      {props.error
        ? <p id={`${props.id}-error`} className="text-xs text-destructive">{props.error}</p>
        : props.hint && (
          <p
            id={`${props.id}-hint`}
            className="text-xs text-muted-foreground"
          >
            {props.hint}
          </p>
        )}
    </div>
  );
}
