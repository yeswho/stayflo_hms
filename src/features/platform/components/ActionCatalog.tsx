'use client';

import type { CatalogEntry } from '../actionCatalog';
import type { PlatformRole } from '@/server/platform';
import type { PropertyRole } from '@/server/rbac';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Link } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { adminLink } from './adminWords';

const KINDS = ['staff', 'platform', 'guest', 'partner', 'function'] as const;
type Kind = (typeof KINDS)[number];

const select = `
  h-9 rounded-md border border-input bg-transparent px-3 text-sm outline-none
  focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50
`;

/**
 * Every server action and server function, grouped by feature (generated from the source, see
 * actionCatalogSource.ts), for debugging: filter by name, permission or words in the description, and open
 * one for its input, who may run it and where it is defined.
 */
export function ActionCatalog(props: { entries: CatalogEntry[] }) {
  const t = useTranslations('AdminActions');
  const docs = useTranslations('AdminActionDocs');
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<Kind | ''>('');
  const [open, setOpen] = useState<CatalogEntry | null>(null);

  const describe = (entry: CatalogEntry) => docs(entry.id as never);
  const q = query.trim().toLowerCase();
  const shown = props.entries.filter(entry => (!kind || entry.kind === kind)
    && (!q || [entry.id, entry.exportName, entry.permission ?? '', describe(entry)].some(text => text.toLowerCase().includes(q))));
  const features = [...new Set(shown.map(entry => entry.feature))];

  return (
    <section aria-labelledby="admin-actions" className="mt-10">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="admin-actions" className="text-sm font-medium">{t('title', { count: props.entries.length })}</h2>
          <p className="mt-0.5 max-w-[75ch] text-sm text-muted-foreground">{t('description')}</p>
        </div>
        <div role="search" className="flex flex-wrap gap-2">
          <label>
            <span className="sr-only">{t('filter_label')}</span>
            <Input
              type="search"
              value={query}
              onChange={event => setQuery(event.target.value)}
              placeholder={t('filter_placeholder')}
              className="w-64"
            />
          </label>
          <label>
            <span className="sr-only">{t('kind_label')}</span>
            <select value={kind} onChange={event => setKind(event.target.value as Kind | '')} className={select}>
              <option value="">{t('kind_all')}</option>
              {KINDS.map(k => <option key={k} value={k}>{t(`kind_${k}`)}</option>)}
            </select>
          </label>
        </div>
      </div>

      {shown.length === 0
        ? (
            <p className="
              rounded-lg border bg-card px-4 py-6 text-sm text-muted-foreground
            "
            >
              {t('none_match')}
            </p>
          )
        : (
            <div className="overflow-x-auto rounded-lg border bg-card">
              <table className="w-full min-w-3xl text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="text-left">
                    <th scope="col" className="px-3 py-2 font-medium">{t('col_action')}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t('col_kind')}</th>
                    <th scope="col" className="px-3 py-2 font-medium">{t('col_permission')}</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      <span className="sr-only">
                        {t('details')}
                      </span>
                    </th>
                  </tr>
                </thead>
                {features.map(feature => (
                  <tbody key={feature}>
                    <tr className="border-t bg-muted/40">
                      <th
                        scope="colgroup"
                        colSpan={4}
                        className="
                          px-3 py-1.5 text-left num text-xs font-medium
                          text-muted-foreground
                        "
                      >
                        {feature}
                      </th>
                    </tr>
                    {shown.filter(entry => entry.feature === feature).map(entry => (
                      <tr key={entry.id} className="border-t align-top">
                        <th
                          scope="row"
                          className="px-3 py-2 text-left font-normal"
                        >
                          <span className="num">{entry.name}</span>
                          <span
                            className="
                              block max-w-xl truncate text-xs
                              text-muted-foreground
                            "
                            title={describe(entry)}
                          >
                            {describe(entry)}
                          </span>
                        </th>
                        <td className="px-3 py-2 text-xs whitespace-nowrap">{t(`kind_${entry.kind}`)}</td>
                        <td className="px-3 py-2 num text-xs whitespace-nowrap">
                          {entry.permission ?? (
                            <span className="text-muted-foreground">
                              {t('checks_itself')}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(entry)} aria-label={t('details_for', { name: entry.name })}>{t('details')}</Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                ))}
              </table>
            </div>
          )}

      <Sheet open={open !== null} onOpenChange={value => !value && setOpen(null)}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-xl
        "
        >
          {open && <ActionDetails entry={open} description={describe(open)} />}
        </SheetContent>
      </Sheet>
    </section>
  );
}

function ActionDetails(props: { entry: CatalogEntry; description: string }) {
  const t = useTranslations('AdminActions');
  const staffRole = useTranslations('StaffPage');
  const platformRole = useTranslations('AdminLayout');
  const { entry } = props;
  const who = entry.kind === 'platform'
    ? entry.roles.map(role => platformRole(`role_${role as PlatformRole}`)).join(', ')
    : entry.kind === 'staff'
      ? [t('org_admins'), ...entry.roles.map(role => staffRole(`role_${role as PropertyRole}`))].join(', ')
      : entry.kind === 'guest' ? t('who_guest') : entry.kind === 'partner' ? t('who_partner') : t('who_function');

  return (
    <>
      <SheetHeader className="px-5 pt-5">
        <SheetTitle className="num break-all">{entry.name}</SheetTitle>
        <SheetDescription>{props.description}</SheetDescription>
      </SheetHeader>
      <dl className="
        grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2 px-5 py-4 text-sm
      "
      >
        <dt className="text-muted-foreground">{t('col_kind')}</dt>
        <dd>
          {t(`kind_${entry.kind}`)}
          {entry.scope && entry.kind === 'staff' && (
            <span className="text-muted-foreground">
              {` · ${t(`scope_${entry.scope as 'org'}`)}`}
            </span>
          )}
        </dd>
        <dt className="text-muted-foreground">{t('col_permission')}</dt>
        <dd className="num break-all">{entry.permission ?? t('checks_itself')}</dd>
        <dt className="text-muted-foreground">{t('who')}</dt>
        <dd>{who}</dd>
        {entry.kind !== 'function' && (
          <>
            <dt className="text-muted-foreground">{t('retries')}</dt>
            <dd>{entry.idempotent ? t('idempotent_yes') : t('idempotent_no')}</dd>
          </>
        )}
        <dt className="text-muted-foreground">{t('defined_in')}</dt>
        <dd className="num text-xs break-all">
          {entry.exportName}
          <span className="block text-muted-foreground">{`${entry.file}:${entry.line}`}</span>
        </dd>
      </dl>
      <section className="border-t px-5 py-4">
        <h3 className="mb-2 text-sm font-medium">{entry.kind === 'function' ? t('parameters') : t('input')}</h3>
        {entry.input.length === 0
          ? <p className="text-sm text-muted-foreground">{t('no_input')}</p>
          : (
              <table className="w-full text-xs">
                <tbody>
                  {entry.input.map(field => (
                    <tr
                      key={field.name}
                      className="
                        border-t
                        first:border-t-0
                      "
                    >
                      <th
                        scope="row"
                        className="
                          py-1.5 pr-3 text-left align-top font-normal
                          whitespace-nowrap
                        "
                      >
                        <span className="num">{field.name}</span>
                        {field.optional && (
                          <StatusBadge
                            tone="neutral"
                            className="ml-1.5"
                          >
                            {t('optional')}
                          </StatusBadge>
                        )}
                      </th>
                      <td className="py-1.5 num break-all text-muted-foreground">{field.type}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
      </section>
      {entry.kind !== 'function' && (
        <p className="border-t px-5 py-4 text-sm">
          <Link href={`/admin/audit?action=${encodeURIComponent(entry.name)}`} className={cn(adminLink)}>{t('audit_link')}</Link>
          <span className="block text-xs text-muted-foreground">{t('audit_hint')}</span>
        </p>
      )}
    </>
  );
}
