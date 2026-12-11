import type { LucideIcon } from 'lucide-react';
import { cn } from '@/utils/Helpers';

/**
 * A blank list that teaches its first step: an icon, what will appear here, and the action that puts
 * something there. A dashed ruled edge marks a page waiting for its first entry (DESIGN.md, Shapes).
 */
export function EmptyState(props: {
  icon: LucideIcon;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  const Icon = props.icon;
  return (
    <div className={cn(`
      flex flex-col items-center rounded-lg border border-dashed bg-card px-6
      py-8 text-center
    `, props.className)}
    >
      <span className="
        mb-3 flex size-9 items-center justify-center rounded-md border
        bg-background text-muted-foreground
      "
      >
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <p className="text-sm font-medium">{props.title}</p>
      {props.description && (
        <p className="mt-1 max-w-sm text-sm text-pretty text-muted-foreground">
          {props.description}
        </p>
      )}
      {props.action && <div className="mt-4 flex flex-wrap justify-center gap-2">{props.action}</div>}
    </div>
  );
}
