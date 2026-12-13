'use client';

import type { AuditRow } from '../tenantModel';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Link } from '@/libs/I18nNavigation';
import { adminLink } from './adminWords';
import { json, utc } from './queueWords';

/**
 * Audit entries, newest first: when, the group and property, who (and who they were impersonated by), what
 * and its outcome, and the record it touched. Each row opens its before/after in a side sheet.
 */
export function AuditTable(props: { rows: AuditRow[]; showOrg?: boolean; empty: string }) {
  const t = useTranslations('AdminAudit');
  const [open, setOpen] = useState<AuditRow | null>(null);

  if (props.rows.length === 0) {
    return (
      <p className="
        rounded-lg border bg-card px-4 py-6 text-sm text-muted-foreground
      "
      >
        {props.empty}
      </p>
    );
  }
  return (
    <>
      <div className="overflow-x-auto rounded-lg border bg-card">
        <table className="w-full min-w-3xl text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="text-left">
              <th scope="col" className="px-3 py-2 font-medium">{t('col_at')}</th>
              {props.showOrg && (
                <th
                  scope="col"
                  className="px-3 py-2 font-medium"
                >
                  {t('col_org')}
                </th>
              )}
              <th scope="col" className="px-3 py-2 font-medium">{t('col_actor')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('col_action')}</th>
              <th scope="col" className="px-3 py-2 font-medium">{t('col_entity')}</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                <span className="sr-only">
                  {t('col_details')}
                </span>
              </th>
            </tr>
          </thead>
          <tbody>
            {props.rows.map(row => (
              <tr key={row.id} className="border-t align-top">
                <td className="
                  px-3 py-2 num whitespace-nowrap text-muted-foreground
                "
                >
                  {utc(row.at)}
                </td>
                {props.showOrg && (
                  <td className="px-3 py-2">
                    {row.orgId
                      ? <Link href={`/admin/organizations/${row.orgId}`} className={adminLink}>{row.orgName ?? row.orgId}</Link>
                      : <span className="text-muted-foreground">{t('platform')}</span>}
                    {row.propertyName && (
                      <span className="block text-xs text-muted-foreground">
                        {row.propertyName}
                      </span>
                    )}
                  </td>
                )}
                <td className="px-3 py-2">
                  {row.actorUserId
                    ? <Link href={`/admin/users/${row.actorUserId}`} className={adminLink}>{row.actorName ?? row.actorUserId}</Link>
                    : <span className="text-muted-foreground">{t(`actor_${row.actorType as 'system'}`)}</span>}
                  <span className="block text-xs text-muted-foreground">
                    {t(`actor_${row.actorType as 'user'}`)}
                    {row.impersonatorUserId && ` · ${t('impersonated_by', { user: row.impersonatorUserId })}`}
                  </span>
                </td>
                <td className="px-3 py-2">
                  <span className="num">{row.action}</span>
                  {row.outcome === 'denied' && (
                    <StatusBadge
                      tone="danger"
                      className="ml-2"
                    >
                      {t('denied')}
                    </StatusBadge>
                  )}
                  {row.reason && (
                    <span
                      className="
                        block max-w-sm truncate text-xs text-muted-foreground
                      "
                      title={row.reason}
                    >
                      {row.reason}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 text-xs text-muted-foreground">
                  {row.entityType && <span>{row.entityType}</span>}
                  {row.entityId && <span className="block max-w-48 truncate num" title={row.entityId}>{row.entityId}</span>}
                </td>
                <td className="px-3 py-2 text-right">
                  <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(row)} aria-label={t('details_for', { action: row.action })}>
                    {t('details')}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Sheet open={open !== null} onOpenChange={value => !value && setOpen(null)}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-xl
        "
        >
          {open && (
            <>
              <SheetHeader className="px-5 pt-5">
                <SheetTitle className="num">{open.action}</SheetTitle>
                <SheetDescription className="num">{utc(open.at)}</SheetDescription>
              </SheetHeader>
              <dl className="
                grid grid-cols-[8rem_1fr] gap-x-4 gap-y-2 px-5 py-4 text-sm
              "
              >
                <dt className="text-muted-foreground">{t('col_outcome')}</dt>
                <dd>{open.outcome === 'denied' ? t('denied') : t('succeeded')}</dd>
                <dt className="text-muted-foreground">{t('col_org')}</dt>
                <dd className="num break-all">{open.orgName ? `${open.orgName} (${open.orgId})` : t('platform')}</dd>
                {open.propertyName && (
                  <>
                    <dt className="text-muted-foreground">{t('col_property')}</dt>
                    <dd>{open.propertyName}</dd>
                  </>
                )}
                <dt className="text-muted-foreground">{t('col_actor')}</dt>
                <dd className="num break-all">{open.actorUserId ?? t(`actor_${open.actorType as 'system'}`)}</dd>
                {open.impersonatorUserId && (
                  <>
                    <dt className="text-muted-foreground">{t('impersonator')}</dt>
                    <dd className="num break-all">{open.impersonatorUserId}</dd>
                  </>
                )}
                {open.entityType && (
                  <>
                    <dt className="text-muted-foreground">{t('col_entity')}</dt>
                    <dd className="num break-all">{`${open.entityType} ${open.entityId ?? ''}`}</dd>
                  </>
                )}
                {open.reason && (
                  <>
                    <dt className="text-muted-foreground">{t('reason')}</dt>
                    <dd>{open.reason}</dd>
                  </>
                )}
              </dl>
              {(['before', 'after'] as const).map(side => (
                <section key={side} className="border-t px-5 py-4">
                  <h3 className="mb-2 text-sm font-medium">{t(side)}</h3>
                  {open[side] === null || open[side] === undefined
                    ? <p className="text-sm text-muted-foreground">{t('nothing')}</p>
                    : (
                        <pre className="
                          max-h-80 overflow-auto rounded-md border bg-muted/40
                          p-3 num text-xs
                        "
                        >
                          {json(open[side])}
                        </pre>
                      )}
                </section>
              ))}
            </>
          )}
        </SheetContent>
      </Sheet>
    </>
  );
}
