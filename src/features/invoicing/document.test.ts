import type { InvoiceDocumentData } from './document';
import { describe, expect, it } from 'vitest';
import en from '@/locales/en.json';
import ne from '@/locales/ne.json';
import { invoiceDocumentHtml } from './document';

const data: InvoiceDocumentData = {
  series: 'invoice',
  number: '2083/84-000042',
  fiscalYear: '2083/84',
  refNumber: null,
  reason: null,
  issuedBusinessDate: '2026-12-07',
  buyerName: 'Asha <Gurung>',
  buyerPan: '609876543',
  seller: { name: 'Hotel Pokhara', pan: '601234567', address: 'Lakeside, Pokhara' },
  currency: 'NPR',
  lines: [{ date: '2026-12-07', description: 'Room', code: 'ROOM', quantity: 1, unitAmountMinor: '1000000', amountMinor: '1000000' }],
  totals: {
    netMinor: '1000000',
    taxes: [{ code: 'SC', name: 'Service charge', amountMinor: '100000' }, { code: 'VAT', name: 'VAT', amountMinor: '143000' }],
    taxableMinor: '1100000',
    totalMinor: '1243000',
    paidMinor: '0',
    balanceMinor: '1243000',
  },
  printNo: 1,
};

describe('invoiceDocumentHtml (Unit 4.8)', () => {
  // check:i18n skips this namespace (the labels are passed as one object, which it can't trace), so parity is checked here
  it('has every label in Nepali that the English document has', () => {
    expect(Object.keys(ne.InvoiceDocument).sort()).toEqual(Object.keys(en.InvoiceDocument).sort());
  });

  it('shows what FR-13.1 requires', () => {
    const html = invoiceDocumentHtml(data, en.InvoiceDocument, 'en');

    for (const text of ['Tax invoice', 'Hotel Pokhara', '601234567', '609876543', '2083/84-000042', '7 Dec 2026', '21 Mangsir 2083', '10,000.00', '1,000.00', '1,430.00', '11,000.00', '12,430.00', 'Rupees twelve thousand four hundred and thirty only', 'रुपैयाँ बाह्र हजार चार सय तीस मात्र']) {
      expect(html).toContain(text);
    }

    // Service charge, then the taxable amount, then VAT (IRD order)
    expect(html.indexOf('Service charge')).toBeLessThan(html.indexOf('Taxable amount'));
    expect(html.indexOf('Taxable amount')).toBeLessThan(html.indexOf('>VAT<'));
  });

  it('prints an Indian invoice with GSTINs, CGST and SGST, no BS date and words in Indian rupees (Unit 8.1)', () => {
    const html = invoiceDocumentHtml({
      ...data,
      number: '2026-27-000001',
      fiscalYear: '2026-27',
      buyerPan: '29AAGCB1286Q1Z0',
      seller: { name: 'Hotel Mumbai', pan: '27AAPFU0939F1ZV', address: 'Colaba, Mumbai', taxIdKind: 'gstin' },
      currency: 'INR',
      totals: {
        netMinor: '700000',
        taxes: [{ code: 'CGST2_5', name: 'CGST 2.5%', amountMinor: '17500', output: true }, { code: 'SGST2_5', name: 'SGST 2.5%', amountMinor: '17500', output: true }],
        taxableMinor: '700000',
        totalMinor: '735000',
        paidMinor: '0',
        balanceMinor: '735000',
      },
    }, en.InvoiceDocument, 'en');

    for (const text of ['GSTIN', 'Buyer&#39;s GSTIN', '27AAPFU0939F1ZV', '29AAGCB1286Q1Z0', 'Total (INR)', '7,350.00', 'CGST 2.5%', 'SGST 2.5%', 'Indian rupees seven thousand three hundred and fifty only']) {
      expect(html).toContain(text);
    }

    // Both GST halves are output taxes: the taxable amount comes before them
    expect(html.indexOf('Taxable amount')).toBeLessThan(html.indexOf('CGST 2.5%'));
    expect(html).not.toContain('Mangsir');
    expect(html).not.toContain('PAN');
    expect(html).not.toContain('रुपैयाँ');
  });

  it('prints a tax ID and no amount in words for another currency (Unit 8.1)', () => {
    const html = invoiceDocumentHtml({
      ...data,
      currency: 'USD',
      seller: { name: 'Lake Inn', pan: 'GB123456789', address: 'Windermere', taxIdKind: 'tax_id' },
      buyerPan: null,
      totals: { netMinor: '10000', taxes: [], taxableMinor: '10000', totalMinor: '10000', paidMinor: '0', balanceMinor: '10000' },
    }, en.InvoiceDocument, 'en');

    expect(html).toContain('Tax ID');
    expect(html).toContain('GB123456789');
    expect(html).toContain('Total (USD)');
    expect(html).not.toContain(en.InvoiceDocument.in_words);
    expect(html).not.toContain('Mangsir');
  });

  it('escapes what staff typed, and marks copies (FR-13.3)', () => {
    expect(invoiceDocumentHtml(data, en.InvoiceDocument, 'en')).toContain('Asha &lt;Gurung&gt;');
    expect(invoiceDocumentHtml(data, en.InvoiceDocument, 'en')).not.toContain('Copy of original');
    expect(invoiceDocumentHtml({ ...data, printNo: 3 }, en.InvoiceDocument, 'en')).toContain('Copy of original — print #3');
  });

  it('prints a credit note against its invoice, and in Nepali', () => {
    const note = invoiceDocumentHtml({ ...data, series: 'credit_note', number: 'CN-2083/84-000001', refNumber: '2083/84-000042', reason: 'Wrong guest', totals: { ...data.totals, totalMinor: '-1243000' } }, ne.InvoiceDocument, 'ne');

    expect(note).toContain('क्रेडिट नोट');
    expect(note).toContain('2083/84-000042');
    expect(note).toContain('Wrong guest');
    expect(note).toContain('ऋण रुपैयाँ बाह्र हजार चार सय तीस मात्र');
    expect(note).toContain('lang="ne"');
  });

  it('lists the room-service items behind the KOT lines, grouped by KOT, after the totals', () => {
    const html = invoiceDocumentHtml({
      ...data,
      orderedItems: [
        { kotNo: 1, businessDate: '2026-12-07', name: 'Chicken <momo>', quantity: 2, unitPriceMinor: '45000', amountMinor: '90000' },
        { kotNo: 1, businessDate: '2026-12-07', name: 'Masala tea', quantity: 1, unitPriceMinor: '12000', amountMinor: '12000' },
        { kotNo: 3, businessDate: '2026-12-07', name: 'Thakali set', quantity: 1, unitPriceMinor: '100000', amountMinor: '100000' },
      ],
    }, en.InvoiceDocument, 'en');

    for (const text of ['Room service orders', 'Chicken &lt;momo&gt;', '450.00', '900.00', 'Masala tea', 'KOT 3', '1,020.00']) {
      expect(html).toContain(text);
    }

    // KOT 1 is labelled once and totalled once (900 + 120); the section follows the invoice's own totals
    expect(html.match(/>KOT 1 </g)).toHaveLength(1);
    expect(html.match(/KOT total/g)).toHaveLength(2);
    expect(html.indexOf('Room service orders')).toBeGreaterThan(html.indexOf('12,430.00'));
    expect(invoiceDocumentHtml(data, en.InvoiceDocument, 'en')).not.toContain('Room service orders');
    expect(invoiceDocumentHtml({ ...data, orderedItems: [{ kotNo: 1, businessDate: '2026-12-07', name: 'Masala tea', quantity: 1, unitPriceMinor: '12000', amountMinor: '12000' }] }, ne.InvoiceDocument, 'ne')).toContain('रुम सर्भिस अर्डर');
  });

  it('carries the group\'s branding: logo, colour and footer (Unit 7.4)', () => {
    const logo = 'data:image/png;base64,iVBORw0KGgo=';
    const html = invoiceDocumentHtml(data, en.InvoiceDocument, 'en', { logoDataUri: logo, primaryColor: '#1d4ed8', footer: 'Pay to NIC Asia 0123\n<Thank you>' });

    expect(html).toContain(`<img class="logo" src="${logo}" alt="">`);
    expect(html).toContain('color: #1d4ed8');
    expect(html).toContain('border-bottom: 1px solid #1d4ed8');
    expect(html).toContain('<p class="brand-footer">Pay to NIC Asia 0123\n&lt;Thank you&gt;</p>');
    // The logo sits above the hotel's name, the footer after the signature line
    expect(html.indexOf('class="logo"')).toBeLessThan(html.indexOf('Hotel Pokhara</h1>'));
    expect(html.indexOf('brand-footer">')).toBeGreaterThan(html.indexOf('<footer>'));
  });

  it('ignores branding it can\'t trust and prints plain without any', () => {
    const html = invoiceDocumentHtml(data, en.InvoiceDocument, 'en', { logoDataUri: 'javascript:alert(1)', primaryColor: 'red;}body{display:none', footer: null });

    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('display:none');
    expect(html).toContain('color: #18181b');
    expect(invoiceDocumentHtml(data, en.InvoiceDocument, 'en')).not.toContain('class="logo"');
    expect(invoiceDocumentHtml(data, en.InvoiceDocument, 'en')).not.toContain('class="brand-footer"');
  });
});
