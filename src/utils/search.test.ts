import { describe, expect, it } from 'vitest';
import { search, searchIndex } from './search';

const items = [
  { name: 'Sunflower oil', nameNe: 'सूर्यमुखी तेल', category: 'Groceries' },
  { name: 'Basmati rice', nameNe: 'बासमती चामल', category: 'Groceries' },
  { name: 'Rice flour', nameNe: null, category: 'Bakery' },
  { name: 'Brown rice', nameNe: null, category: 'Groceries' },
];
const index = searchIndex(items, item => [item.name, item.nameNe, item.category]);
const names = (query: string) => search(index, query).map(item => item.name);

describe('search', () => {
  it('keeps the list as it is for an empty query', () => {
    expect(names('  ')).toEqual(items.map(item => item.name));
  });

  it('ranks a name that starts with the text, then a word that does, then the rest', () => {
    expect(names('rice')).toEqual(['Rice flour', 'Basmati rice', 'Brown rice']);
    expect(names('ric')).toEqual(['Rice flour', 'Basmati rice', 'Brown rice']);
  });

  it('needs every word, in any order, and ignores case and extra spaces', () => {
    expect(names('RICE   brown')).toEqual(['Brown rice']);
    expect(names('bakery rice')).toEqual(['Rice flour']);
  });

  it('finds Nepali names, vowel signs and all', () => {
    expect(names('चामल')).toEqual(['Basmati rice']);
    expect(names('तेल')).toEqual(['Sunflower oil']);
  });

  it('finds nothing for text that isn\'t there', () => {
    expect(names('vinegar')).toEqual([]);
  });

  it('keeps up with a few thousand items', () => {
    const many = searchIndex(Array.from({ length: 5000 }, (_, i) => ({ name: `Item ${i}` })), item => [item.name]);
    const started = performance.now();

    expect(search(many, 'item 4999')).toHaveLength(1);
    expect(performance.now() - started).toBeLessThan(50);
  });
});
