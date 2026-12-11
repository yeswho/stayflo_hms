import { cn } from '@/utils/Helpers';

/** The home page's one content column: every section's edges sit on these two lines. */
export const Wrap = (props: { children: React.ReactNode; className?: string }) => (
  <div className={cn(`
    mx-auto w-full max-w-6xl px-4
    sm:px-6
  `, props.className)}
  >
    {props.children}
  </div>
);
