import { getTranslations } from 'next-intl/server';
import { Skeleton } from '@/components/ui/skeleton';

/**
 * Shown the moment a sidebar link is clicked, while the next page's data loads: the page's usual shape
 * (a header, a strip of figures, a ruled table) so nothing jumps when it arrives.
 */
export default async function PropertyPageLoading() {
  const t = await getTranslations('WorkspaceNav');
  return (
    <div role="status" aria-live="polite">
      <span className="sr-only">{t('loading')}</span>
      <div className="mb-6 space-y-2">
        <Skeleton className="h-7 w-56" />
        <Skeleton className="h-4 w-96 max-w-full" />
      </div>
      <div className="
        mb-6 grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border
        lg:grid-cols-4
      "
      >
        {[0, 1, 2, 3].map(i => (
          <div key={i} className="space-y-2 bg-card p-4">
            <Skeleton className="h-3 w-20" />
            <Skeleton className="h-6 w-12" />
          </div>
        ))}
      </div>
      <div className="overflow-hidden rounded-lg border bg-card">
        <div className="border-b px-4 py-3"><Skeleton className="h-4 w-40" /></div>
        {[0, 1, 2, 3, 4, 5].map(i => (
          <div
            key={i}
            className="
              flex items-center gap-4 border-b px-4 py-3
              last:border-b-0
            "
          >
            <Skeleton className="h-4 w-12" />
            <Skeleton className="h-4 flex-1" />
            <Skeleton className="
              h-4 w-24
              max-sm:hidden
            "
            />
            <Skeleton className="h-4 w-16" />
          </div>
        ))}
      </div>
    </div>
  );
}
