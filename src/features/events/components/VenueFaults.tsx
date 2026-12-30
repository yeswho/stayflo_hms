'use client';

import type { VenueSetupView } from '../queries';
import type { PropertyAction, PropertyRef } from './types';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { describedBy, selectClass, textareaClass } from '@/components/form/fieldProps';
import { CONTROL } from '@/components/form/settingRowProps';
import { GroupHeading, RowGroup, SettingRow } from '@/components/form/SettingRows';
import { StatusBadge } from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Link } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { useItemName } from './venueParts';

const PRIORITIES = ['urgent', 'high', 'normal', 'low'] as const;
const VENUE_ITSELF = 'venue';

/**
 * A venue's faults (FR-27.1, FR-9.4): what is reported and not fixed yet, and a short form to report more,
 * about one of its items (a projector that won't start) or the venue itself. The ticket lands on the
 * Maintenance desk like any other; this needs `maintenance.create`.
 */
export function VenueFaults(props: { property: PropertyRef; venue: VenueSetupView; report: PropertyAction | null; onReported: (title: string) => void }) {
  const t = useTranslations('Venues');
  const tMaintenance = useTranslations('Maintenance');
  const itemName = useItemName();
  const venue = props.venue;
  const [what, setWhat] = useState(venue.equipment[0]?.id ?? VENUE_ITSELF);
  const nameOf = (id: string) => {
    const item = venue.equipment.find(i => i.id === id);
    return item ? itemName(item) : null;
  };
  const suggestTitle = (id: string) => {
    const name = nameOf(id);
    return name ? t('fault_title_default', { item: name }) : '';
  };
  const [title, setTitle] = useState(() => suggestTitle(what));
  const [edited, setEdited] = useState(false);
  const [priority, setPriority] = useState<(typeof PRIORITIES)[number]>('normal');
  const [details, setDetails] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const titleError = error === 'title' ? t('error_fault_title') : undefined;

  const choose = (id: string) => {
    setWhat(id);
    if (!edited) {
      setTitle(suggestTitle(id));
    }
  };
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (title.trim().length < 3) {
      setError('title');
      return;
    }
    setError(null);
    start(async () => {
      const item = what === VENUE_ITSELF ? null : what;
      const result = await props.report!({
        ...props.property,
        idempotencyKey: crypto.randomUUID(),
        input: { roomId: null, venueId: venue.id, venueEquipmentId: item, asset: item ? nameOf(item) : null, title: title.trim(), description: details, priority, assignedTo: null, block: null },
      });
      if (result.ok) {
        props.onReported(title.trim());
      } else {
        setError(result.error.fieldErrors?.venueEquipmentId ? 'gone' : result.error.fieldErrors?.title ? 'title' : 'generic');
      }
    });
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex-1 space-y-7 overflow-y-auto px-5 pb-6">
        <section aria-labelledby="f-open">
          <GroupHeading
            id="f-open"
            title={t('faults_open_title')}
            action={(
              <Link
                href={`/dashboard/${props.property.propertySlug}/maintenance`}
                className="
                  text-xs text-muted-foreground underline-offset-4
                  hover:text-foreground hover:underline
                "
              >
                {t('faults_desk_link')}
              </Link>
            )}
          />
          {venue.faults.length === 0
            ? (
                <p className="
                  rounded-md border border-dashed p-3 text-sm
                  text-muted-foreground
                "
                >
                  {t('faults_none')}
                </p>
              )
            : (
                <RowGroup label={t('faults_open_title')}>
                  {venue.faults.map(fault => (
                    <SettingRow
                      key={fault.id}
                      label={fault.title}
                      hint={(
                        <>
                          {fault.asset ?? t('fault_venue_itself')}
                          {' · '}
                          {tMaintenance(`priority_${fault.priority}`)}
                        </>
                      )}
                    >
                      <StatusBadge tone={fault.status === 'open' ? 'warn' : 'info'}>{tMaintenance(`status_${fault.status}`)}</StatusBadge>
                    </SettingRow>
                  ))}
                </RowGroup>
              )}
        </section>

        {props.report && (
          <form id="f-report" onSubmit={submit} noValidate aria-labelledby="f-new">
            <GroupHeading id="f-new" title={t('fault_new_title')} description={t('fault_new_hint')} />
            <RowGroup>
              <SettingRow id="f-what" label={t('fault_what')}>
                <select id="f-what" className={cn(selectClass, CONTROL)} value={what} onChange={event => choose(event.target.value)}>
                  {venue.equipment.map(item => <option key={item.id} value={item.id}>{itemName(item)}</option>)}
                  <option value={VENUE_ITSELF}>{t('fault_venue_itself')}</option>
                </select>
              </SettingRow>
              <SettingRow id="f-title" label={t('fault_title')} error={titleError}>
                <Input
                  id="f-title"
                  className={CONTROL}
                  maxLength={120}
                  value={title}
                  onChange={(event) => {
                    setTitle(event.target.value);
                    setEdited(true);
                  }}
                  {...describedBy('f-title', titleError)}
                />
              </SettingRow>
              <SettingRow id="f-priority" label={t('fault_priority')}>
                <select id="f-priority" className={cn(selectClass, CONTROL)} value={priority} onChange={event => setPriority(event.target.value as typeof priority)}>
                  {PRIORITIES.map(p => <option key={p} value={p}>{tMaintenance(`priority_${p}`)}</option>)}
                </select>
              </SettingRow>
              <div className="space-y-1.5 px-3 py-2.5">
                <label htmlFor="f-details" className="block text-sm">{t('fault_details')}</label>
                <textarea id="f-details" className={textareaClass} maxLength={2000} placeholder={t('fault_details_placeholder')} value={details} onChange={event => setDetails(event.target.value)} />
              </div>
            </RowGroup>
          </form>
        )}
      </div>
      {props.report && (
        <div className="flex items-center gap-3 border-t px-5 py-4">
          <Button type="submit" form="f-report" pending={pending}>{t('fault_report')}</Button>
          {error && error !== 'title' && (
            <p
              role="alert"
              className="text-sm text-destructive"
            >
              {t(error === 'gone' ? 'error_fault_gone' : 'error_fault')}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
