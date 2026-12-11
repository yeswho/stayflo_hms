import type { ImportMapping } from './fields';
import type { ImportEntity } from './model';
import { IMPORT_FIELDS, suggestDateFormat } from './fields';

// Auto-suggest (FR-15.2, Unit 6.2): which column of a file probably feeds which field, from its heading.
// Pure and client-safe: the mapper starts from it when a batch has no mapping yet.

/** Below this, a heading is left for the user to match. */
const THRESHOLD = 0.75;

/** Lowercase words, accents off (Devanagari signs kept), punctuation and `#` gone. */
function normalize(text: string) {
  return text
    .normalize('NFKD')
    .replace(/\p{Script=Inherited}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim();
}

function bigrams(text: string) {
  const grams = new Map<string, number>();
  for (let i = 0; i < text.length - 1; i++) {
    const gram = text.slice(i, i + 2);
    grams.set(gram, (grams.get(gram) ?? 0) + 1);
  }
  return grams;
}

/** Sørensen–Dice over character pairs: 1 for the same text, 0 for nothing in common. */
function dice(a: string, b: string) {
  if (a.length < 2 || b.length < 2) {
    return 0;
  }
  const left = bigrams(a);
  let shared = 0;
  for (const [gram, count] of bigrams(b)) {
    const there = left.get(gram) ?? 0;
    shared += Math.min(count, there);
  }
  return (2 * shared) / (a.length - 1 + b.length - 1);
}

/**
 * How well a heading names a phrase: 1 when equal, nearly so when only spacing differs ("RoomNo"), 0.9 when
 * the heading holds every word of it and one more ("Guest Email"), else their spelling likeness, discounted.
 */
function headingScore(heading: string, phrase: string) {
  const a = normalize(heading);
  const b = normalize(phrase);
  if (!a || !b) {
    return 0;
  }
  if (a === b) {
    return 1;
  }
  const [ca, cb] = [a.replaceAll(' ', ''), b.replaceAll(' ', '')];
  if (ca === cb) {
    return 0.98;
  }
  const words = new Set(a.split(' '));
  const wanted = b.split(' ');
  if (wanted.every(word => words.has(word)) && words.size <= wanted.length + 1) {
    return 0.9;
  }
  return 0.85 * dice(ca, cb);
}

/**
 * A first mapping for a file: each field takes the column whose heading names it best, best pairs first, a
 * column feeding one field at most. Date fields get the format their sample values suggest.
 */
export function suggestMapping(entity: ImportEntity, columns: readonly string[], samples: readonly (readonly string[])[]): ImportMapping {
  const pairs: { key: string; column: number; score: number }[] = [];
  for (const field of IMPORT_FIELDS[entity]) {
    const phrases = [field.key.replaceAll('_', ' '), ...field.synonyms];
    columns.forEach((heading, column) => {
      const score = Math.max(...phrases.map(phrase => headingScore(heading, phrase)));
      if (score >= THRESHOLD) {
        pairs.push({ key: field.key, column, score });
      }
    });
  }
  // Stable: on a tie the earlier field, then the earlier column, wins
  pairs.sort((x, y) => y.score - x.score);
  const mapping: ImportMapping = {};
  const taken = new Set<number>();
  for (const pair of pairs) {
    if (mapping[pair.key] || taken.has(pair.column)) {
      continue;
    }
    taken.add(pair.column);
    const field = IMPORT_FIELDS[entity].find(f => f.key === pair.key)!;
    mapping[pair.key] = field.type === 'date'
      ? { column: columns[pair.column]!, format: suggestDateFormat(samples.map(row => row[pair.column] ?? '').filter(Boolean)) }
      : { column: columns[pair.column]! };
  }
  return mapping;
}
