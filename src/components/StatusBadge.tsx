import type { Tone } from './statusTones';
import { cn } from '@/utils/Helpers';

const TONE: Record<Tone, { badge: string; dot: string }> = {
  ok: { badge: 'bg-signal-ok/10 text-signal-ok', dot: 'bg-signal-ok' },
  info: { badge: 'bg-signal-info/10 text-signal-info', dot: 'bg-signal-info' },
  warn: { badge: 'bg-signal-warn/10 text-signal-warn', dot: 'bg-signal-warn' },
  danger: { badge: 'bg-signal-danger/10 text-signal-danger', dot: 'bg-signal-danger' },
  neutral: { badge: 'bg-muted text-muted-foreground', dot: 'bg-muted-foreground' },
};

/** A small dot in the tone's colour, for legends and table cells where the word sits beside it. */
export function StatusDot(props: { tone: Tone; className?: string; style?: React.CSSProperties }) {
  return (
    <span
      aria-hidden="true"
      style={props.style}
      className={cn(`inline-block size-2 shrink-0 rounded-full`, TONE[props.tone].dot, props.className)}
    />
  );
}

/** A state as a word on a 10 % tint of its tone, led by its dot. */
export function StatusBadge(props: { tone: Tone; children: React.ReactNode; className?: string }) {
  return (
    <span className={cn(`
      inline-flex h-5 items-center gap-1.5 rounded-md px-1.5 text-xs font-medium
      whitespace-nowrap
    `, TONE[props.tone].badge, props.className)}
    >
      <StatusDot tone={props.tone} className="size-1.5" />
      {props.children}
    </span>
  );
}
