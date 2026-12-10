import type { SheetCell } from './spreadsheet';
import { Buffer } from 'node:buffer';
import { crc32, inflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { toCsv, toXlsx } from './spreadsheet';

const text = (value: string): SheetCell => ({ kind: 'text', value });
const money = (value: string): SheetCell => ({ kind: 'number', value, format: 'money' });

/** Reads a zip's entries through its central directory, checking each CRC. */
function unzip(bytes: Uint8Array): Map<string, string> {
  const buf = Buffer.from(bytes);
  const end = buf.lastIndexOf(Buffer.from([0x50, 0x4B, 0x05, 0x06]));
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const files = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    expect(buf.readUInt32LE(at)).toBe(0x02014B50);

    const crc = buf.readUInt32LE(at + 16);
    const size = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const offset = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLength);
    const start = offset + 30 + buf.readUInt16LE(offset + 26) + buf.readUInt16LE(offset + 28);
    const data = inflateRawSync(buf.subarray(start, start + size));

    expect(crc32(data)).toBe(crc);

    files.set(name, data.toString('utf8'));
    at += 46 + nameLength;
  }
  return files;
}

describe('report files (Unit 4.11)', () => {
  it('writes CSV Excel reads: BOM, CRLF, quoted fields, no formulas from text', () => {
    const csv = new TextDecoder('utf-8', { ignoreBOM: true }).decode(toCsv([
      [text('Guest'), text('Amount')],
      [text('Thapa, "Ram"'), money('12430.00')],
      [text('=HYPERLINK("x")'), money('-500.00')],
      [text('आशा'), null],
    ]));

    expect(csv).toBe('﻿Guest,Amount\r\n"Thapa, ""Ram""",12430.00\r\n"\'=HYPERLINK(""x"")",-500.00\r\nआशा,\r\n');
  });

  it('writes an XLSX package: one sheet, bold header, exact numbers with formats, escaped text', () => {
    const files = unzip(toXlsx('Daily revenue: Dec/7', [
      [text('Date'), text('राजस्व'), text('Occupancy'), text('Rooms')],
      [text('2026-12-07'), money('12430.00'), { kind: 'number', value: '0.6667', format: 'percent' }, { kind: 'number', value: '3', format: 'integer' }],
      [text('<b> & "q"'), null, null, null],
    ]));

    expect([...files.keys()]).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml']);
    expect(files.get('xl/workbook.xml')).toContain('<sheet name="Daily revenue  Dec 7" sheetId="1" r:id="rId1"/>');

    const sheet = files.get('xl/worksheets/sheet1.xml')!;

    expect(sheet).toContain('<c r="B1" t="inlineStr" s="1"><is><t xml:space="preserve">राजस्व</t></is></c>');
    expect(sheet).toContain('<c r="B2" s="3"><v>12430.00</v></c><c r="C2" s="4"><v>0.6667</v></c><c r="D2" s="2"><v>3</v></c>');
    expect(sheet).toContain('<t xml:space="preserve">&lt;b&gt; &amp; &quot;q&quot;</t>');
    expect(sheet).toContain('state="frozen"');
    expect(sheet).not.toContain('r="B3"');
  });
});
