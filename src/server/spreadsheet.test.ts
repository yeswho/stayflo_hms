import type { SheetCell } from './spreadsheet';
import { sheetCells, unzip } from '@tests/support/xlsx';
import { describe, expect, it } from 'vitest';
import { toCsv, toWorkbook, toXlsx } from './spreadsheet';

const text = (value: string): SheetCell => ({ kind: 'text', value });
const money = (value: string): SheetCell => ({ kind: 'number', value, format: 'money' });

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

  it('writes a workbook of several sheets: names unique, bold cells, widths from the content, no freeze without a header', () => {
    const files = unzip(toWorkbook([
      { name: 'Night audit', header: false, rows: [[{ kind: 'text', value: 'Pokhara Lakeside', bold: true }], [], [text('Guest'), text('Rate')], [text('Asha Gurung'), money('5000.00')]] },
      { name: 'Payments', rows: [[text('Method')], [text('Cash')]] },
      { name: 'Payments', rows: [[text('Code')]] },
    ]));

    expect([...files.keys()]).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/worksheets/sheet1.xml', 'xl/worksheets/sheet2.xml', 'xl/worksheets/sheet3.xml']);
    expect(files.get('xl/workbook.xml')).toContain('<sheet name="Night audit" sheetId="1" r:id="rId1"/><sheet name="Payments" sheetId="2" r:id="rId2"/><sheet name="Payments 2" sheetId="3" r:id="rId3"/>');
    expect(files.get('xl/_rels/workbook.xml.rels')).toContain('Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles"');
    expect(files.get('[Content_Types].xml')).toContain('/xl/worksheets/sheet3.xml');

    const first = files.get('xl/worksheets/sheet1.xml')!;

    expect(first).not.toContain('state="frozen"');
    expect(first).toContain('<c r="A1" t="inlineStr" s="1">');
    // Row 3 is a plain row on a sheet without a header row
    expect(first).toContain('<c r="A3" t="inlineStr" s="0">');
    expect(first).toContain('<col min="1" max="1" width="18" customWidth="1"/>');
    expect(sheetCells(first)).toEqual([['Pokhara Lakeside'], [], ['Guest', 'Rate'], ['Asha Gurung', '5000.00']]);
    expect(files.get('xl/worksheets/sheet2.xml')).toContain('state="frozen"');
  });
});
