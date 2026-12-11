import { describe, expect, it } from 'vitest';
import { problemsCsv, problemsFileName } from './problems';

describe('problems file (Unit 6.3)', () => {
  const words = {
    row: 'Row',
    problems: 'Problems',
    warning: 'Warning –',
    label: (field: string) => ({ price: 'Price', code: 'Item code', email: 'Email' })[field] ?? field,
    problem: (code: string) => ({ price_decimals: 'Too many decimals', duplicate_in_file: 'Repeated', existing_guest: 'Already a guest' })[code] ?? code,
  };

  it('keeps the file\'s cells and row numbers, and says what is wrong in a last column', () => {
    const csv = problemsCsv(['Item', 'Price', 'Code'], [
      { rowNo: 4, cells: ['Sekuwa, spicy', '12.345', 'SEK'], errors: { price: 'price_decimals', code: 'duplicate_in_file' }, warnings: null },
      { rowNo: 9, cells: ['=1+1', '80'], errors: null, warnings: { email: 'existing_guest' } },
    ], words);

    expect(csv).toBe('﻿Row,Item,Price,Code,Problems\r\n'
      + '4,"Sekuwa, spicy",12.345,SEK,Price: Too many decimals; Item code: Repeated\r\n'
      + '9,\'=1+1,80,,Warning – Email: Already a guest\r\n');
  });

  it('names the file after the upload', () => {
    expect(problemsFileName('Menu 2026.xlsx')).toBe('Menu 2026 - problems.csv');
  });
});
