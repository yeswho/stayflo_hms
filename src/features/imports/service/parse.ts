import { Buffer } from 'node:buffer';
import ExcelJS from 'exceljs';
import Papa from 'papaparse';
import 'server-only';

// Reads an uploaded CSV or XLSX into a header and numbered text rows (FR-15.1, Unit 6.1). Nothing is
// interpreted here: dates, money and phone numbers are mapped and validated later (Units 6.2–6.3), so every
// cell is kept as the text the user sees in their spreadsheet.

/** FR-15.1: at most 50,000 data rows per file. */
export const MAX_ROWS = 50_000;
/** More columns than any import needs; a wider sheet is almost certainly the wrong file. */
const MAX_COLUMNS = 200;

export type ParseErrorCode = 'unreadable' | 'empty' | 'too_many_rows' | 'too_many_columns';

/** A file the engine can't stage, with a code the UI translates. */
export class ParseError extends Error {
  constructor(readonly code: ParseErrorCode) {
    super(code);
    this.name = 'ParseError';
  }
}

type ParsedRow = {
  /** The row's number in the spreadsheet: the header's row is the first, usually 1. */
  rowNo: number;
  cells: string[];
};

export type ParsedSheet = {
  columns: string[];
  rows: ParsedRow[];
  /** Blank rows between the header and the last data row, left out. */
  skippedEmpty: number;
};

type Record = { rowNo: number; cells: string[] };

const isBlank = (cells: string[]) => cells.every(cell => cell === '');

/** Unique, non-blank headings: a blank one becomes "Column 3", a repeat gets " (2)". */
function headings(cells: string[], width: number): string[] {
  const seen = new Map<string, number>();
  return Array.from({ length: width }, (_, i) => {
    const base = cells[i] || `Column ${i + 1}`;
    const n = (seen.get(base.toLowerCase()) ?? 0) + 1;
    seen.set(base.toLowerCase(), n);
    return n === 1 ? base : `${base} (${n})`;
  });
}

/**
 * Header and rows from records in sheet order: the first non-blank record is the header, blank records
 * are skipped (and counted when data follows them), and every row is padded to the widest one, so a cell
 * past the last heading keeps a "Column N" heading instead of being dropped.
 */
function toSheet(records: Iterable<Record>): ParsedSheet {
  let header: Record | null = null;
  const rows: ParsedRow[] = [];
  let blanks = 0;
  let skippedEmpty = 0;
  let width = 0;
  let previous = 0;
  for (const record of records) {
    // Rows a sheet doesn't store at all (XLSX) are blank too
    if (header) {
      blanks += Math.max(0, record.rowNo - previous - 1);
    }
    previous = record.rowNo;
    const cells = record.cells.map(cell => cell.trim());
    if (isBlank(cells)) {
      if (header) {
        blanks++;
      }
      continue;
    }
    // Trailing blank cells don't widen the sheet
    let end = cells.length;
    while (end > 0 && cells[end - 1] === '') {
      end--;
    }
    width = Math.max(width, end);
    if (width > MAX_COLUMNS) {
      throw new ParseError('too_many_columns');
    }
    if (!header) {
      header = { rowNo: record.rowNo, cells: cells.slice(0, end) };
      continue;
    }
    if (rows.length === MAX_ROWS) {
      throw new ParseError('too_many_rows');
    }
    // Blank rows count only when data follows them, so a file's trailing newlines don't
    skippedEmpty += blanks;
    blanks = 0;
    rows.push({ rowNo: record.rowNo, cells: cells.slice(0, end) });
  }
  if (!header || rows.length === 0) {
    throw new ParseError('empty');
  }
  return {
    columns: headings(header.cells, width),
    rows: rows.map(row => ({ rowNo: row.rowNo, cells: [...row.cells, ...Array.from<string>({ length: width - row.cells.length }).fill('')] })),
    skippedEmpty,
  };
}

/**
 * The file's text. A byte order mark decides (UTF-8, or UTF-16 as Excel's "Unicode text" writes); without
 * one, UTF-8 when the bytes are valid UTF-8, else Windows-1252, which older Excel and many PMS exports use.
 */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
    return new TextDecoder('utf-8').decode(bytes.subarray(3));
  }
  if (bytes[0] === 0xFF && bytes[1] === 0xFE) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes[0] === 0xFE && bytes[1] === 0xFF) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/**
 * The delimiter the header line uses most, outside quotes: comma, tab (Excel's Unicode text), semicolon
 * (Excel in locales with a decimal comma) or pipe. Comma when the header has none of them (one column).
 */
function detectDelimiter(text: string): string {
  const line = text.split(/\r\n|\n|\r/).find(candidate => candidate.trim() !== '') ?? '';
  const counts = new Map<string, number>([[',', 0], ['\t', 0], [';', 0], ['|', 0]]);
  let quoted = false;
  for (const char of line) {
    if (char === '"') {
      quoted = !quoted;
    } else if (!quoted && counts.has(char)) {
      counts.set(char, counts.get(char)! + 1);
    }
  }
  let best = ',';
  for (const [delimiter, n] of counts) {
    if (n > counts.get(best)!) {
      best = delimiter;
    }
  }
  return best;
}

/** CSV (or tab- or semicolon-separated text; the delimiter is detected) in any of the encodings above. */
export function parseCsv(bytes: Uint8Array): ParsedSheet {
  const text = decodeText(bytes);
  if (text.includes('\0')) {
    // NUL characters: a binary file renamed .csv, or UTF-16 without a byte order mark
    throw new ParseError('unreadable');
  }
  const result = Papa.parse<string[]>(text, { skipEmptyLines: false, delimiter: detectDelimiter(text) });
  if (result.errors.some(error => error.type === 'Quotes' && error.code === 'MissingQuotes')) {
    throw new ParseError('unreadable');
  }
  return toSheet(result.data.map((cells, i) => ({ rowNo: i + 1, cells })));
}

/** A number as Excel shows it in General format: no binary noise like 0.30000000000000004. */
function numberText(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Number(value.toPrecision(15)));
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Excel dates arrive as UTC instants of the serial: a date stays `2026-12-08`, a date and time `2026-12-08 14:30`. */
function dateText(value: Date): string {
  const day = `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`;
  const h = value.getUTCHours();
  const m = value.getUTCMinutes();
  const s = value.getUTCSeconds();
  if (h === 0 && m === 0 && s === 0) {
    return day;
  }
  return s === 0 ? `${day} ${pad(h)}:${pad(m)}` : `${day} ${pad(h)}:${pad(m)}:${pad(s)}`;
}

/** One XLSX cell as the text its user sees: formula results, rich text and hyperlinks by their text, errors as blank. */
function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number') {
    return numberText(value);
  }
  if (typeof value === 'boolean') {
    return value ? 'TRUE' : 'FALSE';
  }
  if (value instanceof Date) {
    return dateText(value);
  }
  if ('richText' in value) {
    return value.richText.map(part => part.text).join('');
  }
  if ('error' in value) {
    return '';
  }
  if ('formula' in value || 'sharedFormula' in value) {
    return cellText((value as { result?: ExcelJS.CellValue }).result ?? null);
  }
  if ('text' in value) {
    return typeof value.text === 'string' ? value.text : cellText(value.text as ExcelJS.CellValue);
  }
  return '';
}

/** The first worksheet of an XLSX workbook. */
export async function parseXlsx(bytes: Uint8Array): Promise<ParsedSheet> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(Buffer.from(bytes) as unknown as ExcelJS.Buffer);
  } catch {
    throw new ParseError('unreadable');
  }
  const sheet = workbook.worksheets[0];
  if (!sheet) {
    throw new ParseError('empty');
  }
  // A sheet can claim a million rows of formatting; refuse early instead of reading them all
  if (sheet.actualRowCount > MAX_ROWS + 1 + 1_000) {
    throw new ParseError('too_many_rows');
  }
  const records: Record[] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const values = row.values as ExcelJS.CellValue[];
    // `row.values` is 1-based and sparse
    records.push({ rowNo: row.number, cells: Array.from({ length: Math.max(0, values.length - 1) }, (_, i) => cellText(values[i + 1] ?? null)) });
  });
  return toSheet(records);
}

/** The file's header and rows, or a ParseError saying why it can't be staged. */
export async function parseFile(bytes: Uint8Array, format: 'csv' | 'xlsx'): Promise<ParsedSheet> {
  return format === 'csv' ? parseCsv(bytes) : parseXlsx(bytes);
}
