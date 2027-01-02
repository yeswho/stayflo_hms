/**
 * Instant client-side search over lists already on the page (stock items, accounts): no request per
 * keystroke. Text is folded once per list (case, width and Unicode form; Devanagari vowel signs are kept,
 * since removing combining marks would break Nepali words). Every word typed must appear; whole-name and
 * word-start matches rank above matches inside a word, and ties keep the list's own order.
 */

export type Searchable<T> = { item: T; text: string; head: string };

function fold(text: string): string {
  return text.normalize('NFKC').toLocaleLowerCase().replace(/\s+/g, ' ').trim();
}

/** Fold each entry's words once, so a keystroke only compares strings. `head` is what ranks (its name). */
export function searchIndex<T>(items: readonly T[], words: (item: T) => Array<string | null | undefined>): Searchable<T>[] {
  return items.map((item) => {
    const parts = words(item).filter((part): part is string => Boolean(part));
    return { item, text: fold(parts.join(' ')), head: fold(parts[0] ?? '') };
  });
}

function rank(entry: Searchable<unknown>, query: string): number {
  if (entry.head.startsWith(query)) {
    return 0;
  }
  if (entry.text.startsWith(query) || entry.text.includes(` ${query}`)) {
    return 1;
  }
  return 2;
}

/** The entries matching `query`, best first; all of them, in order, for an empty query. */
export function search<T>(index: readonly Searchable<T>[], query: string): T[] {
  const q = fold(query);
  if (q === '') {
    return index.map(entry => entry.item);
  }
  const terms = q.split(' ');
  const hits: Array<{ item: T; rank: number; at: number }> = [];
  for (let at = 0; at < index.length; at++) {
    const entry = index[at]!;
    if (terms.every(term => entry.text.includes(term))) {
      hits.push({ item: entry.item, rank: rank(entry, q), at });
    }
  }
  hits.sort((a, b) => a.rank - b.rank || a.at - b.at);
  return hits.map(hit => hit.item);
}
