import { cn } from '@/utils/Helpers';

/**
 * A grouped list of settings: one ruled box, one row per setting, the label and its hint on the left and
 * the control in a fixed column on the right, so every control lines up whatever the label's length.
 */
export function RowGroup(props: { children: React.ReactNode; className?: string; label?: string }) {
  return (
    <div
      role={props.label ? 'group' : undefined}
      aria-label={props.label}
      className={cn(`divide-y rounded-md border bg-card`, props.className)}
    >
      {props.children}
    </div>
  );
}

/**
 * The right-hand column of a row: a control, and its unit in a fixed slot so the controls align. The unit is
 * the visible text a screen reader also reads with the label (`withUnit` in `settingRowProps.ts`), so copied text holds it once.
 */
export function RowControl(props: { id?: string; children: React.ReactNode; unit?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('flex shrink-0 items-center gap-2', props.className)}>
      {props.children}
      {props.unit !== undefined && (
        <span
          id={props.id && `${props.id}-unit`}
          className="w-24 truncate text-sm text-muted-foreground"
        >
          {props.unit}
        </span>
      )}
    </div>
  );
}

/**
 * One setting: a label (for `id`) with its hint or error underneath, and the control at the right. The error
 * and hint carry `${id}-error` and `${id}-hint` for `describedBy`.
 */
export function SettingRow(props: {
  id?: string;
  label: React.ReactNode;
  hint?: React.ReactNode;
  error?: string;
  /** Before the label: a checkbox, an icon. */
  lead?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}) {
  const Label = props.id ? 'label' : 'span';
  return (
    <div className={cn('flex min-h-12 items-center gap-3 px-3 py-2', props.className)}>
      {props.lead}
      <div className="min-w-0 flex-1">
        <Label
          id={props.id && `${props.id}-label`}
          htmlFor={props.id}
          className="block text-sm"
        >
          {props.label}
        </Label>
        {props.error
          ? (
              <p
                id={props.id && `${props.id}-error`}
                className="mt-0.5 text-xs text-destructive"
              >
                {props.error}
              </p>
            )
          : props.hint && (
            <p
              id={props.id && `${props.id}-hint`}
              className="mt-0.5 text-xs text-muted-foreground"
            >
              {props.hint}
            </p>
          )}
      </div>
      {props.children}
    </div>
  );
}

/** The heading over a group: a title and, under it, what the group is for. */
export function GroupHeading(props: { id: string; title: React.ReactNode; description?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mb-2 flex items-end justify-between gap-3">
      <div>
        <h3 id={props.id} className="text-sm font-medium">{props.title}</h3>
        {props.description && <p className="text-xs text-muted-foreground">{props.description}</p>}
      </div>
      {props.action}
    </div>
  );
}
