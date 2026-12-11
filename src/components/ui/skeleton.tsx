import { cn } from '@/utils/Helpers';

/** A resting block of the shape about to load. Pulses gently; still under reduced motion. */
function Skeleton({ className, ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn(`
        animate-pulse rounded-md bg-muted
        motion-reduce:animate-none
      `, className)}
      {...props}
    />
  );
}

export { Skeleton };
