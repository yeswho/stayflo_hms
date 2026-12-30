'use client';

import type { VenueSetupView } from '../queries';
import type { PropertyAction, PropertyRef, VenueActions } from './types';
import { Presentation } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { StatusBadge } from '@/components/StatusBadge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { VENUE_LAYOUTS } from '../model';
import { VenueFaults } from './VenueFaults';
import { VenueForm } from './VenueForm';
import { CATEGORY_ICON, useItemName } from './venueParts';

const th = 'h-9 px-3 text-xs font-medium text-muted-foreground';
const td = 'h-14 px-3 py-2 align-middle';
const wide = 'max-md:hidden';
const PRICES = ['halfDay', 'fullDay', 'evening'] as const;
const SHOWN_ITEMS = 3;

type Panel = { kind: 'edit'; venue: VenueSetupView | null } | { kind: 'faults'; venue: VenueSetupView };

/**
 * Settings → Venues (FR-27.1): the property's halls and meeting rooms, what kind each is, its seats per
 * layout, its equipment with any fault not fixed yet, and default hire prices. Edited in the side sheet
 * with `inventory.manage`, deactivated, never deleted; a fault is reported from the venue with
 * `maintenance.create` and lands on the Maintenance desk.
 */
export function VenuesManager(props: {
  property: PropertyRef;
  venues: VenueSetupView[];
  currency: string;
  actions: VenueActions | null;
  reportFault: PropertyAction | null;
}) {
  const t = useTranslations('Venues');
  const tForms = useTranslations('Forms');
  const itemName = useItemName();
  const router = useRouter();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [notice, setNotice] = useState('');
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [toggling, startToggle] = useTransition();
  const done = (message: string) => {
    setPanel(null);
    setNotice(message);
    router.refresh();
  };
  const toggle = (venue: VenueSetupView) => {
    setToggleError(null);
    startToggle(async () => {
      const result = await props.actions!.setActive({ ...props.property, idempotencyKey: crypto.randomUUID(), input: { id: venue.id, active: !venue.isActive } });
      if (result.ok) {
        done(t(venue.isActive ? 'notice_deactivated' : 'notice_reactivated', { name: venue.name }));
      } else {
        setToggleError(tForms('error_generic'));
      }
    });
  };
  const hasActions = props.actions !== null || props.reportFault !== null;
  const editing = panel?.kind === 'edit' ? panel.venue : null;

  return (
    <div>
      <p role="status" className={notice ? 'mb-6 text-sm' : 'sr-only'}>{notice}</p>
      <section aria-labelledby="venues-heading" className="space-y-3">
        <div className="
          flex min-h-9 flex-wrap items-center justify-between gap-3
        "
        >
          <h2 id="venues-heading" className="text-base font-semibold">
            {t('list_title')}
            {props.venues.length > 0 && (
              <span className="ml-2 num font-normal text-muted-foreground">
                {props.venues.length}
              </span>
            )}
          </h2>
          {props.actions && <Button size="sm" onClick={() => setPanel({ kind: 'edit', venue: null })}>{t('add')}</Button>}
        </div>
        {props.venues.length === 0
          ? <EmptyState icon={Presentation} title={t('empty_title')} description={props.actions ? t('empty_body') : t('empty_read_only')} />
          : (
              <div className="overflow-x-auto rounded-md border bg-card">
                <table className="w-full text-left text-sm">
                  <caption className="sr-only">{t('list_title')}</caption>
                  <thead className="border-b bg-muted/40">
                    <tr>
                      <th scope="col" className={th}>{t('column_name')}</th>
                      <th scope="col" className={th}>{t('column_seats')}</th>
                      <th scope="col" className={cn(th, wide)}>{t('column_equipment')}</th>
                      {PRICES.map(key => (
                        <th
                          key={key}
                          scope="col"
                          className={cn(th, wide, `text-right whitespace-nowrap`)}
                        >
                          {t(`price_${key}`)}
                        </th>
                      ))}
                      {hasActions && (
                        <th scope="col" className={th}>
                          <span className="sr-only">{t('column_actions')}</span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {props.venues.map((venue) => {
                      const Icon = CATEGORY_ICON[venue.category];
                      const items = venue.equipment.map(itemName);
                      return (
                        <tr
                          key={venue.id}
                          className={cn(`
                            border-b
                            last:border-0
                          `, !venue.isActive && `text-muted-foreground`)}
                        >
                          <th scope="row" className={cn(td, 'font-normal')}>
                            <span className="flex items-center gap-3">
                              <Icon
                                aria-hidden="true"
                                className="
                                  size-4 shrink-0 text-muted-foreground
                                "
                              />
                              <span className="min-w-0">
                                <span className="
                                  flex flex-wrap items-center gap-2 font-medium
                                "
                                >
                                  {venue.name}
                                  {!venue.isActive && (
                                    <Badge
                                      variant="outline"
                                      className="
                                        font-normal text-muted-foreground
                                      "
                                    >
                                      {t('inactive')}
                                    </Badge>
                                  )}
                                </span>
                                <span className="
                                  block text-xs text-muted-foreground
                                "
                                >
                                  {t(`category_${venue.category}`)}
                                  {venue.nameNe && (
                                    <>
                                      {' · '}
                                      <span lang="ne">{venue.nameNe}</span>
                                    </>
                                  )}
                                </span>
                              </span>
                            </span>
                          </th>
                          <td className={td}>
                            <ul className="flex flex-wrap gap-x-3 gap-y-0.5">
                              {VENUE_LAYOUTS.filter(layout => venue.capacities[layout]).map(layout => (
                                <li key={layout} className="whitespace-nowrap">
                                  <span className="text-muted-foreground">{t(`layout_${layout}`)}</span>
                                  {' '}
                                  <span className="num">{venue.capacities[layout]}</span>
                                </li>
                              ))}
                            </ul>
                          </td>
                          <td className={cn(td, wide)}>
                            <span className="
                              flex flex-wrap items-center gap-x-2 gap-y-1
                            "
                            >
                              {items.length === 0
                                ? <span className="text-muted-foreground">–</span>
                                : (
                                    <span className="text-muted-foreground">
                                      {items.slice(0, SHOWN_ITEMS).join(', ')}
                                      {items.length > SHOWN_ITEMS && ` ${t('items_more', { count: items.length - SHOWN_ITEMS })}`}
                                    </span>
                                  )}
                              {venue.faults.length > 0 && <StatusBadge tone="warn">{t('faults', { count: venue.faults.length })}</StatusBadge>}
                            </span>
                          </td>
                          {PRICES.map(key => (
                            <td
                              key={key}
                              className={cn(td, wide, `text-right num`)}
                            >
                              {venue[key] ?? (
                                <span className="text-muted-foreground">
                                  –
                                </span>
                              )}
                            </td>
                          ))}
                          {hasActions && (
                            <td className={cn(td, 'text-right whitespace-nowrap')}>
                              {props.reportFault && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="
                                    text-muted-foreground
                                    hover:text-foreground
                                  "
                                  onClick={() => setPanel({ kind: 'faults', venue })}
                                  aria-label={t('faults_named', { name: venue.name })}
                                >
                                  {t('faults_action')}
                                </Button>
                              )}
                              {props.actions && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  className="
                                    text-muted-foreground
                                    hover:text-foreground
                                  "
                                  onClick={() => setPanel({ kind: 'edit', venue })}
                                  aria-label={t('edit_named', { name: venue.name })}
                                >
                                  {t('edit')}
                                </Button>
                              )}
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
      </section>

      <Sheet open={panel !== null} onOpenChange={isOpen => !isOpen && setPanel(null)}>
        <SheetContent className="
          w-full gap-0
          sm:max-w-lg
        "
        >
          <SheetHeader className="px-5 pt-5 pb-4">
            <SheetTitle>
              {panel?.kind === 'faults'
                ? t('faults_title', { name: panel.venue.name })
                : editing ? t('edit_title', { name: editing.name }) : t('new_title')}
            </SheetTitle>
            <SheetDescription>{panel?.kind === 'faults' ? t('faults_description') : t('sheet_description')}</SheetDescription>
          </SheetHeader>
          {toggleError && (
            <p
              role="alert"
              className="mx-5 mb-4 text-sm text-destructive"
            >
              {toggleError}
            </p>
          )}
          {panel?.kind === 'edit' && props.actions && (
            <VenueForm
              key={panel.venue?.id ?? 'new'}
              initial={panel.venue}
              currency={props.currency}
              onSubmit={input => panel.venue
                ? props.actions!.update({ ...props.property, idempotencyKey: crypto.randomUUID(), input: { ...input, id: panel.venue.id } })
                : props.actions!.create({ ...props.property, idempotencyKey: crypto.randomUUID(), input })}
              onSaved={() => done(t(panel.venue ? 'notice_saved' : 'notice_created'))}
              footer={panel.venue && (
                <Button type="button" variant="outline" className="ml-auto" pending={toggling} onClick={() => toggle(panel.venue!)}>
                  {panel.venue.isActive ? t('deactivate') : t('reactivate')}
                </Button>
              )}
            />
          )}
          {panel?.kind === 'faults' && (
            <VenueFaults
              key={panel.venue.id}
              property={props.property}
              venue={panel.venue}
              report={props.reportFault}
              onReported={title => done(t('notice_fault_reported', { title, name: panel.venue.name }))}
            />
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
