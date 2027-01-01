import { Buffer } from 'node:buffer';
import { crc32, deflateRawSync } from 'node:zlib';
import 'server-only';

// CSV and XLSX for report exports (FR-14.5, Unit 4.11), without a dependency: an XLSX file is a zip of a
// few XML parts. Numbers are written as exact decimal strings (money from minor units), never floats.

/** One cell. A number's `value` is a decimal string (`12430.00`, `-5`, `0.6667`). `bold` marks a title or heading. */
export type SheetCell
  = | { kind: 'text'; value: string; bold?: boolean }
    | { kind: 'number'; value: string; format: 'integer' | 'money' | 'percent' | 'quantity' }
    | null;

const CRLF = '\r\n';
/** UTF-8 byte order mark, so Excel reads Devanagari in a CSV. */
const BOM = String.fromCharCode(0xFEFF);

/** A text cell Excel would run as a formula (`=`, `+`, `-`, `@`, tab, CR) is prefixed with `'` (CSV injection). */
function safeText(value: string) {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

/**
 * RFC 4180 CSV with a UTF-8 byte order mark, so Excel reads Devanagari. The first row is the header.
 * Numbers are plain decimals (no grouping, no currency), so the file sums as it is.
 */
export function toCsv(rows: SheetCell[][]): Uint8Array {
  const field = (cell: SheetCell) => {
    if (!cell) {
      return '';
    }
    const text = cell.kind === 'text' ? safeText(cell.value) : cell.value;
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return new TextEncoder().encode(`${BOM}${rows.map(row => row.map(field).join(',')).join(CRLF)}${CRLF}`);
}

function xml(value: string) {
  return value
    // Characters XML 1.0 can't hold
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\v\f\u000E-\u001F￾￿]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** A1-style column letters for a 0-based index (0 → A, 26 → AA). */
function column(index: number): string {
  let name = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

// Style indexes into cellXfs below
const STYLE = { header: 1, integer: 2, money: 3, percent: 4, quantity: 5 } as const;

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="#,##0.###"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

/** One worksheet. `header` (the default): the first row is a bold heading, frozen while scrolling. */
export type Sheet = { name: string; rows: SheetCell[][]; header?: boolean };

/** Each column's width in characters, from its longest value, so names aren't cut off when the file opens. */
function widths(rows: SheetCell[][]) {
  const out: number[] = [];
  for (const row of rows) {
    row.forEach((cell, c) => {
      // Numbers show with grouping and decimals, a little longer than their digits
      const length = !cell ? 0 : cell.kind === 'text' ? [...cell.value].length : cell.value.length + 4;
      out[c] = Math.max(out[c] ?? 0, length);
    });
  }
  return out.map(length => Math.min(Math.max(length + 2, 8), 60));
}

function sheetXml({ rows, header = true }: Sheet) {
  const cols = widths(rows).map((width, c) => `<col min="${c + 1}" max="${c + 1}" width="${width}" customWidth="1"/>`).join('');
  const body = rows.map((row, r) => {
    const cells = row.map((cell, c) => {
      if (!cell) {
        return '';
      }
      const ref = `${column(c)}${r + 1}`;
      if (cell.kind === 'text') {
        const style = (header && r === 0) || cell.bold ? STYLE.header : 0;
        return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xml(cell.value)}</t></is></c>`;
      }
      return `<c r="${ref}" s="${STYLE[cell.format]}"><v>${cell.value}</v></c>`;
    }).join('');
    return `<row r="${r + 1}">${cells}</row>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0">${header ? '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' : ''}</sheetView></sheetViews>${cols ? `<cols>${cols}</cols>` : ''}<sheetData>${body}</sheetData></worksheet>`;
}

/** Stores `files` in a zip, deflated, with UTF-8 names and a fixed 1980-01-01 timestamp (reproducible). */
function zip(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(file.name, 'utf8');
    const packed = deflateRawSync(file.data);
    const crc = crc32(file.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034B50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12); // 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(file.data.byteLength, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014B50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(file.data.byteLength, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, packed);
    centrals.push(central, name);
    offset += local.length + name.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054B50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

/** An XLSX workbook of one sheet whose first row is a bold, frozen header. */
export function toXlsx(sheetName: string, rows: SheetCell[][]): Uint8Array {
  return toWorkbook([{ name: sheetName, rows }]);
}

/** An XLSX workbook of several sheets, in order (the first opens). */
export function toWorkbook(sheets: Sheet[]): Uint8Array {
  const encode = (text: string) => new TextEncoder().encode(text);
  // Sheet names: at most 31 characters, none of []:*?/\, and no two alike
  const names: string[] = [];
  for (const sheet of sheets) {
    const base = sheet.name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Report';
    let name = base;
    for (let n = 2; names.includes(name); n++) {
      name = `${base.slice(0, 28)} ${n}`;
    }
    names.push(name);
  }
  const n = sheets.map((_, i) => i + 1);
  return zip([
    { name: '[Content_Types].xml', data: encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${n.map(i => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`) },
    { name: '_rels/.rels', data: encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`) },
    { name: 'xl/workbook.xml', data: encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${n.map(i => `<sheet name="${xml(names[i - 1]!)}" sheetId="${i}" r:id="rId${i}"/>`).join('')}</sheets></workbook>`) },
    { name: 'xl/_rels/workbook.xml.rels', data: encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${n.map(i => `<Relationship Id="rId${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`) },
    { name: 'xl/styles.xml', data: encode(STYLES) },
    ...sheets.map((sheet, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: encode(sheetXml(sheet)) })),
  ]);
}
