'use client';

import { Check, ChevronsUpDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useId, useRef, useState } from 'react';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { cn } from '@/utils/Helpers';
import { search, searchIndex } from '@/utils/search';

export type SearchOption = {
  value: string;
  label: string;
  /** A second line: a unit, a code, what is held. Searched too. */
  hint?: string | null;
  /** Other words it should be found by, e.g. its name in the other language. */
  keywords?: Array<string | null | undefined>;
  /** Options of one group come together; the group's label heads them. */
  group?: string;
};

/** Enough to scan; past it the list asks for another letter rather than rendering hundreds of rows. */
const SHOWN = 50;

/**
 * A select that can be typed into (a WAI-ARIA combobox): focus it and type part of a name, in English
 * or Nepali, and the list narrows as you type; arrow keys move, Enter picks, Escape closes (and only the
 * list, not the sheet it sits in), Tab leaves. Filtering is done in the browser on the options it was
 * given, deferred so typing never waits on the list, and at most 50 rows are drawn.
 */
export function SearchSelect(props: {
  'id': string;
  'value': string;
  'options': readonly SearchOption[];
  'onChange': (value: string) => void;
  'placeholder'?: string;
  'className'?: string;
  'disabled'?: boolean;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean | 'true' | 'false';
  'aria-required'?: boolean | 'true' | 'false';
}) {
  const t = useTranslations('Forms');
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const deferred = useDeferredValue(query);

  const selected = props.options.find(option => option.value === props.value) ?? null;
  const index = searchIndex(props.options, option => [option.label, option.hint, ...(option.keywords ?? [])]);
  const matches = search(index, deferred);
  const shown = matches.slice(0, SHOWN);
  const current = Math.min(active, shown.length - 1);
  const optionId = (i: number) => `${listId}-o${i}`;

  const close = () => {
    setOpen(false);
    setQuery('');
    setActive(0);
  };
  const choose = (option: SearchOption | undefined) => {
    if (option) {
      props.onChange(option.value);
    }
    close();
  };
  const move = (to: number) => {
    const next = Math.max(0, Math.min(shown.length - 1, to));
    setActive(next);
    document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' });
  };

  return (
    <Popover open={open && !props.disabled} onOpenChange={next => (next ? setOpen(true) : close())}>
      <PopoverAnchor asChild>
        <div className={cn('relative', props.className)}>
          <input
            ref={inputRef}
            id={props.id}
            type="text"
            role="combobox"
            autoComplete="off"
            disabled={props.disabled}
            spellCheck={false}
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={open && current >= 0 ? optionId(current) : undefined}
            aria-describedby={props['aria-describedby']}
            aria-invalid={props['aria-invalid']}
            aria-required={props['aria-required']}
            placeholder={selected ? selected.label : props.placeholder ?? t('search_placeholder')}
            value={open ? query : selected?.label ?? ''}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
              setOpen(true);
            }}
            onBlur={close}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                if (!open) {
                  setOpen(true);
                  return;
                }
                move(current + (event.key === 'ArrowDown' ? 1 : -1));
              } else if (event.key === 'Home' && open) {
                event.preventDefault();
                move(0);
              } else if (event.key === 'End' && open) {
                event.preventDefault();
                move(shown.length - 1);
              } else if (event.key === 'Enter' && open) {
                // Pick, and never submit the form around it. Typed faster than the list redrew: the first match
                // of what is typed now, not a row of the list still on screen
                event.preventDefault();
                choose(deferred === query ? shown[current] : search(index, query)[0]);
              }
            }}
            className="
              h-9 w-full min-w-0 rounded-md border border-input bg-transparent
              pr-8 pl-3 text-sm outline-none
              placeholder:text-muted-foreground
              focus-visible:border-ring focus-visible:ring-[3px]
              focus-visible:ring-ring/50
              disabled:cursor-not-allowed disabled:opacity-50
              aria-invalid:border-destructive
              dark:bg-input/30
            "
          />
          <ChevronsUpDown
            aria-hidden="true"
            className="
              pointer-events-none absolute top-1/2 right-2.5 size-4
              -translate-y-1/2 text-muted-foreground
            "
          />
        </div>
      </PopoverAnchor>
      <PopoverContent
        onOpenAutoFocus={event => event.preventDefault()}
        // Scrolling the list (its scrollbar too) mustn't take the focus from the box
        onMouseDown={event => event.preventDefault()}
        onCloseAutoFocus={event => event.preventDefault()}
        onInteractOutside={(event) => {
          // A click back in the box keeps the list open
          if (inputRef.current?.contains(event.target as Node)) {
            event.preventDefault();
          }
        }}
        className="
          max-h-72 w-auto max-w-[min(32rem,calc(100vw-1.5rem))]
          min-w-(--radix-popover-trigger-width) overflow-y-auto p-1
        "
      >
        <ul id={listId} role="listbox" aria-label={selected?.label}>
          {shown.map((option, i) => {
            const heading = option.group && option.group !== shown[i - 1]?.group ? option.group : null;
            return (
              <li key={option.value} role="presentation">
                {heading && (
                  <p
                    role="presentation"
                    className="
                      px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground
                    "
                  >
                    {heading}
                  </p>
                )}
                <div
                  id={optionId(i)}
                  role="option"
                  aria-selected={option.value === props.value}
                  tabIndex={-1}
                  // Keep the focus in the box, so the pick doesn't blur and close first
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => choose(option)}
                  onMouseMove={() => i !== current && setActive(i)}
                  className={cn(`
                    flex cursor-pointer items-start gap-2 rounded-sm px-2 py-1.5
                  `, i === current && 'bg-accent text-accent-foreground')}
                >
                  <Check
                    aria-hidden="true"
                    className={cn(`mt-0.5 size-4 shrink-0`, option.value !== props.value && `
                      invisible
                    `)}
                  />
                  <span className="min-w-0">
                    <span className="block truncate">{option.label}</span>
                    {option.hint && (
                      <span className="
                        block truncate text-xs text-muted-foreground
                      "
                      >
                        {option.hint}
                      </span>
                    )}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
        {shown.length === 0 && (
          <p role="status" className="px-2 py-3 text-muted-foreground">
            {t('search_none', { query: deferred.trim() })}
          </p>
        )}
        {matches.length > SHOWN && (
          <p
            role="status"
            className="border-t px-2 pt-2 pb-1 text-xs text-muted-foreground"
          >
            {t('search_more', { shown: SHOWN, total: matches.length })}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
