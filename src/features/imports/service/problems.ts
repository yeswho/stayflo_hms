import type { SheetCell } from '@/server/spreadsheet';
import { toCsv } from '@/server/spreadsheet';
import 'server-only';

// The problems file of a checked batch (FR-15.3, Unit 6.3): the rows that won't be imported or carry a
// warning, as they were in the file, with what's wrong in a last column, so the user fixes the file and
// uploads it again. CSV with a byte order mark, so Excel opens Devanagari as it is.

type Words = {
  row: string;
  problems: string;
  warning: string;
  label: (field: string) => string;
  problem: (code: string) => string;
};

type ProblemRow = { rowNo: number; cells: string[]; errors: Record<string, string> | null; warnings: Record<string, string> | null };

export function problemsCsv(columns: readonly string[], rows: readonly ProblemRow[], words: Words): string {
  const cell = (value: string): SheetCell => ({ kind: 'text', value });
  const describe = (row: ProblemRow) => [
    ...Object.entries(row.errors ?? {}).map(([field, code]) => `${words.label(field)}: ${words.problem(code)}`),
    ...Object.entries(row.warnings ?? {}).map(([field, code]) => `${words.warning} ${words.label(field)}: ${words.problem(code)}`),
  ].join('; ');
  const sheet: SheetCell[][] = [
    [cell(words.row), ...columns.map(cell), cell(words.problems)],
    ...rows.map(row => [
      { kind: 'number' as const, value: String(row.rowNo), format: 'integer' as const },
      ...columns.map((_, i) => cell(row.cells[i] ?? '')),
      cell(describe(row)),
    ]),
  ];
  // The byte order mark stays: the browser writes the text back as UTF-8, BOM first, for Excel
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(toCsv(sheet));
}

/** `menu 2026.xlsx` → `menu 2026 - problems.csv`. */
export const problemsFileName = (fileName: string) => `${fileName.replace(/\.[a-z0-9]+$/i, '')} - problems.csv`;
