'use client';

import type { GuestLookup, GuestRow } from './types';
import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/utils/Helpers';
import { formatPhone } from '../model';

/**
 * Type-ahead guest search (FR-5.2), a WAI-ARIA combobox: type two or more characters, move with the arrow
 * keys, Enter picks, Escape closes. Names come with phone and email so namesakes can be told apart.
 * With `onSearchAll`, Enter without a highlighted guest hands the text to the host (the guests list).
 */
export function GuestPicker(props: {
  id: string;
  label: string;
  lookup: GuestLookup;
  onSelect: (guest: GuestRow) => void;
  onSearchAll?: (query: string) => void;
  /** The text as it is typed, for a host that offers to create the guest from it. */
  onQueryChange?: (query: string) => void;
  defaultQuery?: string;
  placeholder?: string;
  className?: string;
}) {
  const t = useTranslations('Guests');
  const listId = useId();
  const [query, setQuery] = useState(props.defaultQuery ?? '');
  const [results, setResults] = useState<GuestRow[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [searched, setSearched] = useState('');
  const latestRef = useRef('');
  const { lookup } = props;

  useEffect(() => {
    const q = query.trim();
    latestRef.current = q;
    if (q.length < 2) {
      return;
    }
    // Wait for a pause in typing; ignore answers to anything but the latest text
    const timer = setTimeout(async () => {
      const rows = await lookup(q);
      if (latestRef.current === q) {
        setResults(rows);
        setSearched(q);
        setActive(-1);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [query, lookup]);

  const typed = query.trim();
  const ready = typed.length >= 2 && searched === typed;
  const showList = open && ready;
  const choose = (guest: GuestRow) => {
    setOpen(false);
    props.onSelect(guest);
  };

  return (
    <div className={cn('relative', props.className)}>
      <label htmlFor={props.id} className="sr-only">{props.label}</label>
      <Input
        id={props.id}
        type="text"
        enterKeyHint="search"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={showList && active >= 0 ? `${listId}-${active}` : undefined}
        placeholder={props.placeholder ?? t('picker_placeholder')}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          props.onQueryChange?.(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' && ready) {
            event.preventDefault();
            setOpen(true);
            setActive(i => Math.min(i + 1, results.length - 1));
          } else if (event.key === 'ArrowUp' && showList) {
            event.preventDefault();
            setActive(i => Math.max(i - 1, -1));
          } else if (event.key === 'Escape' && showList) {
            event.preventDefault();
            setOpen(false);
          } else if (event.key === 'Enter') {
            event.preventDefault();
            if (showList && active >= 0 && results[active]) {
              choose(results[active]);
            } else if (props.onSearchAll) {
              setOpen(false);
              props.onSearchAll(typed);
            }
          }
        }}
      />
      <ul
        id={listId}
        role="listbox"
        aria-label={props.label}
        className={cn(
          `
            absolute inset-x-0 top-full z-20 mt-1 max-h-80 overflow-y-auto
            rounded-md border bg-popover py-1 text-sm
          `,
          !showList && 'hidden',
        )}
      >
        {results.map((guest, i) => (
          <li
            key={guest.id}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === active}
            className={cn('cursor-pointer px-3 py-2', i === active && `
              bg-accent
            `)}
            // Keep focus in the input, so the list doesn't close before the click lands
            onMouseDown={event => event.preventDefault()}
            onMouseEnter={() => setActive(i)}
            onClick={() => choose(guest)}
          >
            <span className="font-medium">{`${guest.firstName} ${guest.lastName}`.trim()}</span>
            {guest.vip && <span className="ml-2 text-xs font-medium">{t('vip')}</span>}
            <span className="block num text-xs text-muted-foreground">
              {[guest.phone && formatPhone(guest.phone), guest.email].filter(Boolean).join(' · ') || t('no_contact')}
            </span>
          </li>
        ))}
        {results.length === 0 && (
          <li
            role="presentation"
            className="px-3 py-2 text-muted-foreground"
          >
            {t('picker_none')}
          </li>
        )}
      </ul>
      {/* Announces the result count; the list itself is not a live region */}
      <p role="status" className="sr-only">{showList ? t('picker_count', { count: results.length }) : ''}</p>
    </div>
  );
}
