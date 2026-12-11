/**
 * The one heading of a page: title, a one-line description, and the page's own actions on the right
 * (wrapping under the title on narrow screens). The workspace shell carries the property and the date,
 * so a page never repeats them.
 */
export function PageHeader(props: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
}) {
  return (
    <div className="
      mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-3
      print:hidden
    "
    >
      <div className="min-w-0">
        <h1 className="
          text-xl font-semibold tracking-tight text-balance
          sm:text-2xl
        "
        >
          {props.title}
        </h1>
        {props.description && (
          <p className="mt-1 max-w-[75ch] text-sm text-muted-foreground">{props.description}</p>
        )}
      </div>
      {props.actions && <div className="flex flex-wrap items-center gap-2">{props.actions}</div>}
    </div>
  );
}
