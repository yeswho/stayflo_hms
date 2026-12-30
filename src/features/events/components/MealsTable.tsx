'use client';

import type { EventFormOptions } from '../queries';
import type { MealDraft } from './drafts';
import { Plus, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { selectClass } from '@/components/form/fieldProps';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Link } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { formatMoney, toMinor } from '@/utils/money';
import { formatAd } from '@/utils/nepali-date';
import { MAX_DAY_MEALS } from '../model';

const small = 'text-xs font-normal text-muted-foreground';

/**
 * One event day's meals (Unit 14.3, FR-27.2): a catering item, when it is served and the plates planned,
 * which start from the day's guaranteed headcount. Billed at the higher of planned and served, at close.
 */
export function MealsTable(props: {
  id: string;
  day: number;
  date: string;
  meals: MealDraft[];
  /** Plates a new meal starts with: the day's guaranteed headcount. */
  defaultPlates: string;
  catering: EventFormOptions['catering'];
  /** Items the event already has that are no longer on the catering menu, by id. */
  kept: Map<string, { name: string; price: string }>;
  propertySlug: string;
  currency: string;
  errors: Record<string, string | undefined>;
  readOnly: boolean;
  onChange: (meals: MealDraft[]) => void;
}) {
  const t = useTranslations('Events');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const money = (price: string) => formatMoney(toMinor(price, props.currency), props.currency, locale);
  const set = (m: number, patch: Partial<MealDraft>) => props.onChange(props.meals.map((meal, i) => (i === m ? { ...meal, ...patch } : meal)));
  const focusLater = (target: string) => requestAnimationFrame(() => document.getElementById(target)?.focus());
  const add = () => {
    props.onChange([...props.meals, { menuItemId: props.catering[0]?.id ?? '', time: '12:30', plates: props.defaultPlates, note: '' }]);
    focusLater(`${props.id}-m${props.meals.length}-item`);
  };

  if (props.catering.length === 0 && props.meals.length === 0) {
    return props.readOnly
      ? null
      : (
          <p className="text-sm text-muted-foreground">
            {t.rich('meals_no_catering', {
              link: chunks => (
                <Link
                  href={`/dashboard/${props.propertySlug}/settings/menu`}
                  className="
                    underline underline-offset-4
                    hover:text-foreground
                  "
                >
                  {chunks}
                </Link>
              ),
            })}
          </p>
        );
  }

  return (
    <div className="space-y-1">
      {props.meals.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">{t('meals_of', { date: formatAd(props.date, locale) })}</caption>
            <thead>
              <tr className="border-b">
                <th scope="col" className={cn(small, 'pb-1')}>{t('field_meal')}</th>
                <th scope="col" className={cn(small, 'pb-1')}>{t('field_serve_at')}</th>
                <th scope="col" className={cn(small, 'pb-1 text-right')}>{t('field_plates')}</th>
                <th scope="col" className={cn(small, 'w-full pb-1')}>{t('field_meal_note')}</th>
                {!props.readOnly && (
                  <th scope="col">
                    <span className="sr-only">{t('column_actions')}</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {props.meals.map((meal, m) => {
                const mid = `${props.id}-m${m}`;
                const path = `days.${props.day}.meals.${m}`;
                const kept = props.kept.get(meal.menuItemId);
                const item = props.catering.find(c => c.id === meal.menuItemId);
                const rowErrors = ['menuItemId', 'time', 'plates', 'note'].map(f => props.errors[`${path}.${f}`]).filter(Boolean);
                return (
                  // Meals have no id of their own while editing: the position is the identity
                  // eslint-disable-next-line react/no-array-index-key
                  <tr key={m} className="align-top">
                    <td className="py-1.5 pr-2">
                      <Label htmlFor={`${mid}-item`} className="sr-only">{t('field_meal')}</Label>
                      <select
                        id={`${mid}-item`}
                        className={cn(selectClass, 'min-w-56')}
                        value={meal.menuItemId}
                        onChange={event => set(m, { menuItemId: event.target.value })}
                        aria-invalid={props.errors[`${path}.menuItemId`] ? true : undefined}
                      >
                        {!item && !kept && <option value="">{t('choose_meal')}</option>}
                        {!item && kept && <option value={meal.menuItemId}>{t('meal_option', { name: kept.name, price: money(kept.price) })}</option>}
                        {props.catering.map(c => <option key={c.id} value={c.id}>{t('meal_option', { name: c.name, price: money(c.price) })}</option>)}
                      </select>
                    </td>
                    <td className="py-1.5 pr-2">
                      <Label htmlFor={`${mid}-time`} className="sr-only">{t('field_serve_at')}</Label>
                      <Input
                        id={`${mid}-time`}
                        type="time"
                        className="w-24 num"
                        value={meal.time}
                        onChange={event => set(m, { time: event.target.value })}
                        aria-invalid={props.errors[`${path}.time`] ? true : undefined}
                      />
                    </td>
                    <td className="py-1.5 pr-2">
                      <Label htmlFor={`${mid}-plates`} className="sr-only">{t('field_plates')}</Label>
                      <Input
                        id={`${mid}-plates`}
                        className="w-20 text-right num"
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={10000}
                        value={meal.plates}
                        onChange={event => set(m, { plates: event.target.value })}
                        aria-invalid={props.errors[`${path}.plates`] ? true : undefined}
                      />
                    </td>
                    <td className="py-1.5 pr-2">
                      <Label htmlFor={`${mid}-note`} className="sr-only">{t('field_meal_note')}</Label>
                      <Input
                        id={`${mid}-note`}
                        className="min-w-40"
                        maxLength={300}
                        value={meal.note}
                        placeholder={t('meal_note_example')}
                        onChange={event => set(m, { note: event.target.value })}
                      />
                      {rowErrors.length > 0 && (
                        <p
                          role="alert"
                          className="mt-1 text-xs text-destructive"
                        >
                          {rowErrors.join(' ')}
                        </p>
                      )}
                    </td>
                    {!props.readOnly && (
                      <td className="py-1.5 text-right">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={t('remove_meal', { name: item?.name ?? kept?.name ?? '', time: meal.time })}
                          onClick={() => {
                            props.onChange(props.meals.filter((_, i) => i !== m));
                            focusLater(`${props.id}-add-meal`);
                          }}
                        >
                          <X aria-hidden="true" />
                        </Button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {!props.readOnly && props.catering.length > 0 && (
        <Button
          id={`${props.id}-add-meal`}
          type="button"
          size="sm"
          variant="ghost"
          className="
            text-muted-foreground
            hover:text-foreground
          "
          disabled={props.meals.length >= MAX_DAY_MEALS}
          onClick={add}
        >
          <Plus aria-hidden="true" />
          {t('add_meal')}
        </Button>
      )}
    </div>
  );
}
