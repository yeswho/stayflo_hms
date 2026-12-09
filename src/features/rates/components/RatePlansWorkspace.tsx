'use client';

import type { PropertyAction, PropertyRef, RatePlanActions, RatePlanRow } from './types';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { RatePlanForm } from './RatePlanForm';
import { RatePlansTable } from './RatePlansTable';

/**
 * Rate plans page body (PRD FR-4.1): base plans each followed by the plans derived from them. Create and
 * edit happen in a right-hand sheet; plans are deactivated, never deleted. Without `actions` it is read-only.
 */
export function RatePlansWorkspace(props: {
  property: PropertyRef;
  plans: RatePlanRow[];
  currency: string;
  actions?: RatePlanActions;
  /** Called after a successful change, to reload the server data. */
  onChanged: () => void;
}) {
  const t = useTranslations('RatePlansPage');
  const tForms = useTranslations('Forms');
  // undefined: closed; null: a new plan
  const [panel, setPanel] = useState<RatePlanRow | null | undefined>(undefined);
  // One idempotency key per opened form: a retried submission creates nothing twice
  const [submissionKey, setSubmissionKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [panelError, setPanelError] = useState<string | null>(null);
  const [toggling, startToggle] = useTransition();
  const { actions, plans } = props;

  const open = (plan: RatePlanRow | null) => {
    setNotice(null);
    setPanelError(null);
    setSubmissionKey(crypto.randomUUID());
    setPanel(plan);
  };
  const call = (action: PropertyAction, input: Record<string, unknown>) =>
    action({ ...props.property, input, idempotencyKey: submissionKey });
  const done = (message: string) => {
    setPanel(undefined);
    setNotice(message);
    props.onChanged();
  };

  const toggleActive = (plan: RatePlanRow) => {
    if (!actions) {
      return;
    }
    setPanelError(null);
    startToggle(async () => {
      const result = await call(actions.setRatePlanActive, { id: plan.id, active: !plan.isActive });
      if (result.ok) {
        done(plan.isActive ? t('notice_deactivated', { code: plan.code }) : t('notice_reactivated', { code: plan.code }));
        return;
      }
      const reason = result.error.fieldErrors?.active?.[0];
      setPanelError(reason === 'has_active_children'
        ? t('error_has_active_children')
        : reason === 'parent_inactive' ? t('error_parent_inactive') : tForms('error_generic'));
    });
  };

  const parentsFor = (plan: RatePlanRow | null) =>
    plans.filter(p => p.pricing.kind === 'base' && p.isActive && p.id !== plan?.id);
  const hasChildren = (plan: RatePlanRow | null) =>
    Boolean(plan && plans.some(p => p.pricing.kind !== 'base' && p.pricing.parentId === plan.id));

  return (
    <div>
      {/* Always mounted so screen readers announce the change; takes no space while empty */}
      <p role="status" className={notice ? 'mb-6 text-sm' : 'sr-only'}>{notice}</p>

      <section aria-labelledby="plans-heading" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 id="plans-heading" className="text-base font-semibold">
            {t('plans_title')}
            <span className="ml-2 num text-sm font-normal text-muted-foreground">{plans.filter(plan => plan.isActive).length}</span>
          </h2>
          {actions && <Button size="sm" onClick={() => open(null)}>{t('add_plan')}</Button>}
        </div>
        {plans.length === 0
          ? (
              <div className="
                rounded-md border border-dashed bg-card px-5 py-8 text-sm
              "
              >
                <p className="font-medium">{t('empty_title')}</p>
                <p className="mt-1 text-muted-foreground">{actions ? t('empty_body') : t('empty_read_only')}</p>
              </div>
            )
          : <RatePlansTable plans={plans} currency={props.currency} onEdit={actions && open} />}
      </section>

      {actions && (
        <Sheet open={panel !== undefined} onOpenChange={isOpen => !isOpen && setPanel(undefined)}>
          <SheetContent className="
            w-full gap-0
            sm:max-w-md
          "
          >
            <SheetHeader className="px-5 pt-5 pb-4">
              <SheetTitle>{panel ? t('edit_title', { code: panel.code }) : t('new_title')}</SheetTitle>
              <SheetDescription>{t('sheet_description')}</SheetDescription>
            </SheetHeader>
            {panelError && (
              <p
                role="alert"
                className="mx-5 mb-4 text-sm text-destructive"
              >
                {panelError}
              </p>
            )}
            {panel !== undefined && (
              <RatePlanForm
                key={panel?.id ?? 'new'}
                initial={panel ?? undefined}
                parents={parentsFor(panel)}
                hasChildren={hasChildren(panel)}
                currency={props.currency}
                onSubmit={input => panel ? call(actions.updateRatePlan, { ...input, id: panel.id }) : call(actions.createRatePlan, input)}
                onSaved={() => done(panel ? t('notice_saved') : t('notice_created'))}
                footer={panel && (
                  <Button type="button" variant="outline" className="ml-auto" disabled={toggling} onClick={() => toggleActive(panel)}>
                    {panel.isActive ? t('deactivate') : t('reactivate')}
                  </Button>
                )}
              />
            )}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
