import { Buffer } from 'node:buffer';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { decodeText, MAX_ROWS, parseCsv, ParseError, parseFile, parseXlsx } from './parse';

const utf8 = (text: string) => new TextEncoder().encode(text);
const BOM = [0xEF, 0xBB, 0xBF];

async function xlsx(build: (sheet: ExcelJS.Worksheet) => void) {
  const workbook = new ExcelJS.Workbook();
  build(workbook.addWorksheet('Guests'));
  workbook.addWorksheet('Ignored').addRow(['not', 'read']);
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

async function codeOf(work: Promise<unknown> | (() => unknown)) {
  try {
    await (typeof work === 'function' ? work() : work);
  } catch (error) {
    return error instanceof ParseError ? error.code : String(error);
  }
  return 'parsed';
}

describe('import file parsing (Unit 6.1)', () => {
  describe('encodings', () => {
    it('reads UTF-8 with and without a byte order mark, keeping Devanagari', () => {
      const text = 'first_name,last_name\nराम,श्रेष्ठ\n';

      expect(decodeText(new Uint8Array([...BOM, ...utf8(text)]))).toBe(text);
      expect(decodeText(utf8(text))).toBe(text);
      expect(parseCsv(new Uint8Array([...BOM, ...utf8(text)])).columns).toEqual(['first_name', 'last_name']);
    });

    it('falls back to Windows-1252 for bytes that aren\'t UTF-8', () => {
      // "José" and "Müller" as Windows-1252, as older Excel saves CSV
      const bytes = new Uint8Array([...utf8('name,city\nJos'), 0xE9, ...utf8(',M'), 0xFC, ...utf8('nchen\n')]);

      expect(parseCsv(bytes).rows[0]!.cells).toEqual(['José', 'München']);
    });

    it('reads UTF-16 with its byte order mark (Excel\'s Unicode text), tab-separated', () => {
      const text = 'room\ttype\n101\tDLX\n';
      const le = new Uint8Array([0xFF, 0xFE, ...Buffer.from(text, 'utf16le')]);

      expect(parseCsv(le)).toEqual({ columns: ['room', 'type'], rows: [{ rowNo: 2, cells: ['101', 'DLX'] }], skippedEmpty: 0 });
    });

    it('refuses binary data passed off as CSV', async () => {
      expect(await codeOf(() => parseCsv(new Uint8Array([0x50, 0x4B, 0x03, 0x04, 0x00, 0x00, 0x08, 0x00])))).toBe('unreadable');
    });
  });

  describe('CSV', () => {
    it('numbers rows as the spreadsheet does, skips blank rows and counts only those before data', () => {
      const sheet = parseCsv(utf8('\r\nroom,type\r\n101,DLX\r\n,\r\n  \r\n102,STE\r\n\r\n\r\n'));

      expect(sheet).toEqual({
        columns: ['room', 'type'],
        rows: [{ rowNo: 3, cells: ['101', 'DLX'] }, { rowNo: 6, cells: ['102', 'STE'] }],
        skippedEmpty: 2,
      });
    });

    it('detects semicolons, keeps quoted commas and line breaks, and trims cells', () => {
      const sheet = parseCsv(utf8('name;note\n" Asha Gurung ";"Late arrival; ""VIP""\nsecond line"\n'));

      expect(sheet.rows[0]!.cells).toEqual(['Asha Gurung', 'Late arrival; "VIP"\nsecond line']);
    });

    it('names blank and repeated headings, and keeps cells past the last heading', () => {
      const sheet = parseCsv(utf8('Phone,,phone\n1,2,3,4\n5\n'));

      expect(sheet.columns).toEqual(['Phone', 'Column 2', 'phone (2)', 'Column 4']);
      expect(sheet.rows.map(row => row.cells)).toEqual([['1', '2', '3', '4'], ['5', '', '', '']]);
    });

    it('refuses a file with a header and no data, or no header at all', async () => {
      expect(await codeOf(() => parseCsv(utf8('room,type\n\n')))).toBe('empty');
      expect(await codeOf(() => parseCsv(utf8('\n  \n')))).toBe('empty');
    });

    it('refuses an unterminated quote', async () => {
      expect(await codeOf(() => parseCsv(utf8('name,note\nAsha,"never closed\n')))).toBe('unreadable');
    });
  });

  describe('XLSX', () => {
    it('reads the first sheet\'s cells as their text: dates, numbers, formulas, rich text, links', async () => {
      const bytes = await xlsx((sheet) => {
        sheet.addRow(['name', 'arrival', 'price', 'nights', 'total', 'note', 'site', 'vip']);
        sheet.addRow([
          'Asha',
          new Date(Date.UTC(2026, 11, 8)),
          450.5,
          0.1 + 0.2,
          { formula: 'C2*2', result: 901 },
          { richText: [{ text: 'Late ' }, { font: { bold: true }, text: 'arrival' }] },
          { text: 'StayFlo', hyperlink: 'https://example.com' },
          true,
        ]);
        sheet.addRow(['Bikash', new Date(Date.UTC(2026, 11, 9, 14, 30)), 9841234567, 2, { error: '#DIV/0!' }, null, null, false]);
      });

      const sheet = await parseXlsx(bytes);

      expect(sheet.columns).toEqual(['name', 'arrival', 'price', 'nights', 'total', 'note', 'site', 'vip']);
      expect(sheet.rows).toEqual([
        { rowNo: 2, cells: ['Asha', '2026-12-08', '450.5', '0.3', '901', 'Late arrival', 'StayFlo', 'TRUE'] },
        { rowNo: 3, cells: ['Bikash', '2026-12-09 14:30', '9841234567', '2', '', '', '', 'FALSE'] },
      ]);
    });

    it('skips blank rows, stored or not, and keeps sheet row numbers', async () => {
      const bytes = await xlsx((sheet) => {
        sheet.getRow(2).values = ['room', 'type'];
        sheet.getRow(3).values = ['101', 'DLX'];
        sheet.getRow(4).values = ['', ''];
        sheet.getRow(7).values = ['102', 'STE'];
      });

      expect(await parseXlsx(bytes)).toEqual({
        columns: ['room', 'type'],
        rows: [{ rowNo: 3, cells: ['101', 'DLX'] }, { rowNo: 7, cells: ['102', 'STE'] }],
        skippedEmpty: 3,
      });
    });

    it('refuses a file that isn\'t a workbook', async () => {
      expect(await codeOf(parseFile(utf8('room,type\n101,DLX\n'), 'xlsx'))).toBe('unreadable');
    });
  });

  describe('limits', () => {
    const csv = (rows: number) => utf8(`guest,phone\n${Array.from({ length: rows }, (_, i) => `Guest ${i},98${i}`).join('\n')}\n`);

    it(`stages exactly ${MAX_ROWS.toLocaleString('en')} data rows`, () => {
      const sheet = parseCsv(csv(MAX_ROWS));

      expect(sheet.rows).toHaveLength(MAX_ROWS);
      expect(sheet.rows.at(-1)).toEqual({ rowNo: MAX_ROWS + 1, cells: [`Guest ${MAX_ROWS - 1}`, `98${MAX_ROWS - 1}`] });
    });

    it('refuses one row more, in CSV and XLSX', async () => {
      expect(await codeOf(() => parseCsv(csv(MAX_ROWS + 1)))).toBe('too_many_rows');

      const bytes = await xlsx((sheet) => {
        sheet.addRow(['guest']);
        for (let i = 0; i <= MAX_ROWS; i++) {
          sheet.addRow([`Guest ${i}`]);
        }
      });

      expect(await codeOf(parseXlsx(bytes))).toBe('too_many_rows');
    }, 60_000);

    it('refuses a sheet wider than 200 columns', async () => {
      expect(await codeOf(() => parseCsv(utf8(`${Array.from({ length: 201 }, (_, i) => `c${i}`).join(',')}\n1\n`)))).toBe('too_many_columns');
    });
  });
});
