import type { AuditFilters, AuditRow, Paged } from '../tenantModel';
import { useTranslations } from 'next-intl';
import { PageHeader } from '@/components/PageHeader';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Link } from '@/libs/I18nNavigation';
import { AUDIT_ACTOR_TYPES, AUDIT_OUTCOMES, filterHref } from '../tenantModel';
import { AuditTable } from './AuditTable';
import { Pager } from './OrgList';

const select = `
  h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm outline-none
  focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50
`;

/**
 * /admin/audit: every audit entry on the platform, newest first, filtered by group, actor, action prefix,
 * outcome, actor type and UTC days. The filters are a GET form, so a view is a link support can share.
 */
export function AuditLog(props: { page: Paged<AuditRow>; filters: AuditFilters; orgName: string | null }) {
  const t = useTranslations('AdminAudit');
  const { page, filters } = props;
  const { after: _after, ...kept } = filters;
  const filtered = Object.values(kept).some(Boolean);
  return (
    <>
      <PageHeader title={t('title')} description={t('description')} />
      <form
        method="get"
        role="search"
        aria-label={t('filters')}
        className="
          mb-4 grid grid-cols-2 gap-3 rounded-lg border bg-card p-3
          sm:grid-cols-4
          lg:grid-cols-8
        "
      >
        <div className="col-span-2 space-y-1.5">
          <Label htmlFor="a-org">{t('filter_org')}</Label>
          <Input id="a-org" name="org" className="num" defaultValue={filters.org ?? ''} placeholder="org_…" spellCheck={false} />
          {props.orgName && <p className="text-xs text-muted-foreground">{props.orgName}</p>}
        </div>
        <div className="col-span-2 space-y-1.5">
          <Label htmlFor="a-actor">{t('filter_actor')}</Label>
          <Input id="a-actor" name="actor" className="num" defaultValue={filters.actor ?? ''} placeholder="user_…" spellCheck={false} />
        </div>
        <div className="col-span-2 space-y-1.5">
          <Label htmlFor="a-action">{t('filter_action')}</Label>
          <Input id="a-action" name="action" className="num" defaultValue={filters.action ?? ''} placeholder="guest." spellCheck={false} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="a-outcome">{t('filter_outcome')}</Label>
          <select id="a-outcome" name="outcome" defaultValue={filters.outcome ?? ''} className={select}>
            <option value="">{t('any')}</option>
            {AUDIT_OUTCOMES.map(outcome => <option key={outcome} value={outcome}>{t(outcome)}</option>)}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="a-type">{t('filter_actor_type')}</Label>
          <select id="a-type" name="actorType" defaultValue={filters.actorType ?? ''} className={select}>
            <option value="">{t('any')}</option>
            {AUDIT_ACTOR_TYPES.map(type => <option key={type} value={type}>{t(`actor_${type}`)}</option>)}
          </select>
        </div>
        <div className="
          col-span-2 space-y-1.5
          sm:col-span-1
          lg:col-span-2
        "
        >
          <Label htmlFor="a-from">{t('filter_from')}</Label>
          <Input id="a-from" name="from" type="date" className="num" defaultValue={filters.from ?? ''} />
        </div>
        <div className="
          col-span-2 space-y-1.5
          sm:col-span-1
          lg:col-span-2
        "
        >
          <Label htmlFor="a-to">{t('filter_to')}</Label>
          <Input id="a-to" name="to" type="date" className="num" defaultValue={filters.to ?? ''} />
        </div>
        <div className="
          col-span-2 flex items-end gap-2
          sm:col-span-4
          lg:col-span-4 lg:justify-end
        "
        >
          {filtered && <Button asChild variant="ghost"><Link href="/admin/audit">{t('clear')}</Link></Button>}
          <Button type="submit" variant="outline">{t('apply')}</Button>
        </div>
      </form>
      <p className="mb-2 text-xs text-muted-foreground">{t('utc_hint')}</p>
      <AuditTable rows={page.rows} showOrg empty={filtered ? t('none_match') : t('none')} />
      <Pager first={Boolean(filters.after)} next={page.next} href={after => filterHref('/admin/audit', kept, after)} />
    </>
  );
}
