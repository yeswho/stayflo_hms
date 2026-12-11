'use client';

import type { VariantProps } from 'class-variance-authority';
import { Slot } from '@radix-ui/react-slot';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { cn } from '@/utils/Helpers';
import { buttonVariants } from './buttonVariants';

/** Clears the "pressed last" mark of the previous button, so only one button on the page holds it. */
let releaseLast: (() => void) | null = null;

/**
 * The shared button. `pending` disables it, so a second click can't fire the action twice, and sets
 * `aria-busy`. The spinner shows on the button that started the work: when several buttons share one busy
 * flag (a row of "Acknowledge" buttons), only the one pressed last spins and the rest simply wait. The label
 * stays, so the width holds.
 */
function Button({
  className,
  variant,
  size,
  asChild = false,
  pending = false,
  disabled,
  children,
  onClick,
  ...props
}: React.ComponentProps<'button'>
  & VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
    pending?: boolean;
  }) {
  const [pressed, setPressed] = useState(false);

  if (asChild) {
    return (
      <Slot data-slot="button" className={cn(buttonVariants({ variant, size, className }))} onClick={onClick} {...props}>
        {children}
      </Slot>
    );
  }

  const spinning = pending && (pressed || releaseLast === null);
  return (
    <button
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      disabled={disabled || pending}
      aria-busy={spinning || undefined}
      onClick={(event) => {
        if (!pressed) {
          releaseLast?.();
          setPressed(true);
          releaseLast = () => setPressed(false);
        }
        onClick?.(event);
      }}
      {...props}
    >
      {spinning && (
        <Loader2
          aria-hidden="true"
          className="
            animate-spin
            motion-reduce:animate-none
          "
        />
      )}
      {children}
    </button>
  );
}

export { Button };
