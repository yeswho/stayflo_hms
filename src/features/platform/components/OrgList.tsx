import type { OrgFilters, OrgRow, Paged } from '../tenantModel';
import { useTranslations } from 'next-intl';
import { PageHeader } from '@/components/PageHeader';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Link } from '@/libs/I18nNavigation';
import { filterHref, ORG_STATUSES } from '../tenantModel';
import { adminLink, ORG_TONE } from './adminWords';

const select = `
  h-9 rounded-md border border-input bg-transparent px-3 text-sm outline-none
  focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50
`;

/** /admin/organizations: every hotel group, newest first, searchable by name, slug or Clerk id. */
export function OrgList(props: { page: Paged<OrgRow>; filters: OrgFilters }) {
  const t = useTranslations('AdminOrgs');
  const { page, filters } = props;
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      {/* A plain GET form: the filters live in the URL, so a view can be shared and reloaded */}
      <form
        method="get"
        role="search"
        className="mb-4 flex flex-wrap items-end gap-2"
      >
        <label className="
          grow
          sm:max-w-sm
        "
        >
          <span className="sr-only">{t('search_label')}</span>
          <Input name="q" type="search" defaultValue={filters.q ?? ''} placeholder={t('search_placeholder')} />
        </label>
        <label>
          <span className="sr-only">{t('status_label')}</span>
          <select name="status" defaultValue={filters.status ?? ''} className={select}>
            <option value="">{t('status_all')}</option>
            {ORG_STATUSES.map(status => <option key={status} value={status}>{t(`status_${status}`)}</option>)}
          </select>
        </label>
        <Button type="submit" variant="outline">{t('search')}</Button>
      </form>

      {page.rows.length === 0
        ? (
            <p className="
              rounded-lg border bg-card px-4 py-6 text-sm text-muted-foreground
            "
            >
              {filters.q || filters.status ? t('none_match') : t('none')}
            </p>
          )
        : (
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full min-w-2xl text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="text-left">
                    <th scope="col" className="px-3 py-2 font-medium">{t('col_name')}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t('col_status')}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t('col_properties')}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">{t('col_members')}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t('col_created')}</th>
                  </tr>
                </thead>
                <tbody>
                  {page.rows.map(org => (
                    <tr key={org.id} className="border-t">
                      <th
                        scope="row"
                        className="px-3 py-2 text-left font-normal"
                      >
                        <Link
                          href={`/admin/organizations/${org.id}`}
                          className={`
                            font-medium
                            ${adminLink}
                          `}
                        >
                          {org.name}
                        </Link>
                        <span className="
                          block num text-xs text-muted-foreground
                        "
                        >
                          {org.slug ? `${org.slug} · ${org.id}` : org.id}
                        </span>
                      </th>
                      <td className="px-3 py-2"><StatusBadge tone={ORG_TONE[org.status]}>{t(`status_${org.status}`)}</StatusBadge></td>
                      <td className="px-3 py-2 text-right num">{org.properties}</td>
                      <td className="px-3 py-2 text-right num">{org.members}</td>
                      <td className="px-3 py-2 num text-muted-foreground">{org.createdAt.slice(0, 10)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      <Pager first={Boolean(filters.after)} next={page.next} href={after => filterHref('/admin/organizations', { q: filters.q, status: filters.status }, after)} />
    </>
  );
}

/** "First page" when paged, "Next" when there is more. Keyset paging has no page numbers. */
export function Pager(props: { first: boolean; next: string | null; href: (after: string | null) => string }) {
  const t = useTranslations('AdminOrgs');
  if (!props.first && !props.next) {
    return null;
  }
  return (
    <nav aria-label={t('pages')} className="mt-3 flex justify-end gap-2">
      {props.first && <Button asChild size="sm" variant="ghost"><Link href={props.href(null)}>{t('first_page')}</Link></Button>}
      {props.next && <Button asChild size="sm" variant="outline"><Link href={props.href(props.next)}>{t('next_page')}</Link></Button>}
    </nav>
  );
}
