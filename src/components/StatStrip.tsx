/**
 * A strip of a page's headline figures, ruled into equal cells (no cards, no shadows): a label, the
 * figure in tabular monospace, and one line of context.
 */
export function StatStrip(props: { label: string; stats: { label: string; value: React.ReactNode; hint?: React.ReactNode }[] }) {
  return (
    <dl
      aria-label={props.label}
      className="
        grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border
        lg:grid-cols-4
      "
    >
      {props.stats.map(stat => (
        <div key={stat.label} className="flex flex-col bg-card px-4 py-3">
          <dt className="text-xs font-medium text-muted-foreground">{stat.label}</dt>
          <dd className="mt-1 num text-2xl/tight font-semibold tracking-tight">
            {stat.value}
          </dd>
          {stat.hint && <dd className="mt-0.5 text-xs text-muted-foreground">{stat.hint}</dd>}
        </div>
      ))}
    </dl>
  );
}
