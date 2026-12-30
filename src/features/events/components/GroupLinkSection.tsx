'use client';

import type { EventDetail, GroupChoice } from '../queries';
import type { PropertyAction, PropertyRef } from './types';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { selectClass } from '@/components/form/fieldProps';
import { Button } from '@/components/ui/button';
import { buttonVariants } from '@/components/ui/buttonVariants';
import { Label } from '@/components/ui/label';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { formatAd } from '@/utils/nepali-date';

/**
 * The group block of the event's overnight guests (Unit 14.4, FR-27.4). Rooms stay with the block and halls
 * with the event; this links the two pages. Link an open block, or start one filled in from the event.
 */
export function GroupLinkSection(props: {
  property: PropertyRef;
  event: Pick<EventDetail, 'id' | 'group'>;
  choices: GroupChoice[];
  /** Null without event.manage, or once the event is over. */
  link: PropertyAction | null;
  /** May hold rooms for a new block (`group_block.manage`). */
  canStart: boolean;
  /** May open the block's page (`group_block.read`). */
  canOpen: boolean;
}) {
  const t = useTranslations('Events');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [choice, setChoice] = useState(() => props.choices[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const { group } = props.event;
  const base = `/dashboard/${props.property.propertySlug}`;
  const dates = (g: { arrival: string; departure: string }) => `${formatAd(g.arrival, locale)} – ${formatAd(g.departure, locale)}`;

  const call = (groupBlockId: string | null) => {
    setError(null);
    start(async () => {
      const result = await props.link!({ ...props.property, idempotencyKey: crypto.randomUUID(), input: { id: props.event.id, groupBlockId } });
      if (result.ok) {
        router.refresh();
        return;
      }
      const f = result.error.fieldErrors ?? {};
      setError(f.groupBlockId?.[0] === 'taken' ? t('error_group_taken', { no: f.eventNo?.[0] ?? '', name: f.eventName?.[0] ?? '' }) : t('error_status'));
    });
  };

  if (!group && !props.link) {
    return null;
  }

  return (
    <section aria-labelledby="event-group" className="mb-10 space-y-3">
      <div>
        <h2 id="event-group" className="text-base font-semibold">{t('group_title')}</h2>
        <p className="text-sm text-muted-foreground">{t('group_hint')}</p>
      </div>
      <div className="
        flex flex-wrap items-end gap-3 rounded-md border bg-card p-4
      "
      >
        {group
          ? (
              <>
                <p className="text-sm">
                  {props.canOpen
                    ? (
                        <Link
                          href={`${base}/groups/${group.id}`}
                          className="font-medium underline underline-offset-4"
                        >
                          {group.name}
                        </Link>
                      )
                    : <span className="font-medium">{group.name}</span>}
                  <span className="ml-2 num text-muted-foreground">{dates(group)}</span>
                  {group.status === 'released' && (
                    <span className="ml-2 text-muted-foreground">
                      {t('group_released')}
                    </span>
                  )}
                </p>
                {props.link && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="ml-auto"
                    pending={pending}
                    onClick={() => call(null)}
                  >
                    {t('group_unlink')}
                  </Button>
                )}
              </>
            )
          : (
              <>
                {props.choices.length > 0 && (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="e-group">{t('group_choose')}</Label>
                      <select id="e-group" className={selectClass} value={choice} onChange={event => setChoice(event.target.value)}>
                        {props.choices.map(c => <option key={c.id} value={c.id}>{`${c.name} · ${dates(c)}`}</option>)}
                      </select>
                    </div>
                    <Button type="button" variant="outline" pending={pending} disabled={!choice} onClick={() => call(choice)}>{t('group_link')}</Button>
                  </>
                )}
                {props.canStart && (
                  <Link href={`${base}/groups?event=${props.event.id}`} className={buttonVariants({ variant: props.choices.length > 0 ? 'ghost' : 'outline' })}>
                    {t('group_start')}
                  </Link>
                )}
                {props.choices.length === 0 && !props.canStart && (
                  <p className="text-sm text-muted-foreground">
                    {t('group_none')}
                  </p>
                )}
              </>
            )}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  );
}
