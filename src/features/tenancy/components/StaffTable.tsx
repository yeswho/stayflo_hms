'use client';

import type { ActionCall, ActionResult } from '@/server/action';
import type { PropertyRole } from '@/server/rbac';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Badge } from '@/components/ui/badge';

export type StaffMemberRow = {
  userId: string;
  name: string;
  email: string | null;
  isOrgAdmin: boolean;
  isSelf: boolean;
  /** propertyId → role */
  roles: Record<string, PropertyRole>;
};

export type StaffPropertyColumn = {
  id: string;
  name: string;
  /** Roles the current user may grant here. Empty means read-only for them. */
  grantable: PropertyRole[];
};

type SetPropertyRole = (
  call: ActionCall<'org'>,
) => Promise<ActionResult<{ userId: string; propertyId: string; role: PropertyRole | null }>>;

/**
 * Whether the current user may change this member's role on this property. Mirrors the service rules
 * (PRD FR-2.2) so controls the server would refuse are never shown.
 */
function isEditable(member: StaffMemberRow, column: StaffPropertyColumn) {
  if (member.isSelf || member.isOrgAdmin || column.grantable.length === 0) {
    return false;
  }
  const current = member.roles[column.id];
  return !current || column.grantable.includes(current);
}

export function StaffTable(props: {
  members: StaffMemberRow[];
  properties: StaffPropertyColumn[];
  setPropertyRole: SetPropertyRole;
}) {
  const t = useTranslations('StaffPage');
  const [members, setMembers] = useState(props.members);
  const [status, setStatus] = useState<{ kind: 'saved' | 'error'; message: string } | null>(null);
  const [pending, startTransition] = useTransition();

  if (props.properties.length === 0) {
    return (
      <p className="rounded-md border bg-card p-5 text-sm text-muted-foreground">
        {t('no_properties')}
      </p>
    );
  }
  if (members.length === 0) {
    return (
      <p className="rounded-md border bg-card p-5 text-sm text-muted-foreground">
        {t('no_members')}
      </p>
    );
  }

  const changeRole = (member: StaffMemberRow, propertyId: string, value: string) => {
    const role = value === '' ? null : value as PropertyRole;
    setStatus(null);
    startTransition(async () => {
      const result = await props.setPropertyRole({ input: { userId: member.userId, propertyId, role } });
      if (!result.ok) {
        setStatus({ kind: 'error', message: result.error.code === 'FORBIDDEN' ? t('error_forbidden') : t('error_generic') });
        return;
      }
      setMembers(current => current.map((m) => {
        if (m.userId !== member.userId) {
          return m;
        }
        const roles = { ...m.roles };
        if (role) {
          roles[propertyId] = role;
        } else {
          delete roles[propertyId];
        }
        return { ...m, roles };
      }));
      setStatus({ kind: 'saved', message: t('saved') });
    });
  };

  return (
    <div className="rounded-md border bg-card p-5">
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b">
              <th scope="col" className="py-2 pr-4 font-semibold">{t('column_member')}</th>
              {props.properties.map(column => (
                <th
                  key={column.id}
                  scope="col"
                  className="py-2 pr-4 font-semibold"
                >
                  {column.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {members.map(member => (
              <tr
                key={member.userId}
                className="
                  border-b
                  last:border-0
                "
              >
                <th scope="row" className="py-3 pr-4 align-top font-medium">
                  <div>
                    {member.name}
                    {member.isSelf && (
                      <span className="ml-2 text-muted-foreground">
                        {`(${t('you')})`}
                      </span>
                    )}
                  </div>
                  {member.email && member.email !== member.name && (
                    <div className="text-xs font-normal text-muted-foreground">{member.email}</div>
                  )}
                </th>

                {member.isOrgAdmin
                  ? (
                      <td
                        colSpan={props.properties.length}
                        className="py-3 pr-4 align-top"
                      >
                        <Badge variant="secondary">{t('org_admin_access')}</Badge>
                      </td>
                    )
                  : props.properties.map((column) => {
                      const current = member.roles[column.id];
                      if (!isEditable(member, column)) {
                        return (
                          <td key={column.id} className="py-3 pr-4 align-top">
                            {current
                              ? t(`role_${current}`)
                              : (
                                  <span className="text-muted-foreground">
                                    {t('no_access')}
                                  </span>
                                )}
                          </td>
                        );
                      }
                      return (
                        <td key={column.id} className="py-3 pr-4 align-top">
                          <select
                            aria-label={t('role_for', { name: member.name, property: column.name })}
                            className="
                              rounded-md border bg-background px-2 py-1
                            "
                            value={current ?? ''}
                            disabled={pending}
                            onChange={event => changeRole(member, column.id, event.target.value)}
                          >
                            <option value="">{t('no_access')}</option>
                            {column.grantable.map(role => (
                              <option key={role} value={role}>{t(`role_${role}`)}</option>
                            ))}
                          </select>
                        </td>
                      );
                    })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {status && (
        <p
          role="status"
          className={status.kind === 'error'
            ? `mt-3 text-sm text-destructive`
            : `mt-3 text-sm text-muted-foreground`}
        >
          {status.message}
        </p>
      )}
    </div>
  );
}
