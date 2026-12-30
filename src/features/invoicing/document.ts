import type { InvoiceLine, InvoiceSeller, InvoiceTotals } from './schema';
import type { PrintBranding } from '@/features/tenancy';
import { amountInWords } from '@/utils/amount-words';
import { formatMoney } from '@/utils/money';
import { adToBs, formatAd, formatBs, isAdInBsRange } from '@/utils/nepali-date';

// The printed invoice (FR-13.1, Unit 4.8): one self-contained HTML document with its own styles, used by
// the print view in the app and by the worker, which prints it to PDF with headless Chromium. Pure: no
// server-only, no React, no next/*. Labels come from the `InvoiceDocument` locale namespace.
//
// Branding (Unit 7.4) is the group's current logo, colour and footer, passed in at render time: it dresses
// the document but is not part of the invoice's frozen content (seller, buyer, lines, totals).

export type InvoiceDocumentData = {
  series: 'invoice' | 'credit_note';
  /** `2082/83-000123` */
  number: string;
  fiscalYear: string;
  /** The invoice a credit note cancels, and why. */
  refNumber: string | null;
  reason: string | null;
  issuedBusinessDate: string;
  buyerName: string;
  buyerPan: string | null;
  seller: InvoiceSeller;
  currency: string;
  lines: InvoiceLine[];
  totals: InvoiceTotals;
  /** 0 or 1: the original; later prints say "Copy of original — print #n" (FR-13.3). */
  printNo: number;
  /** Room-service items behind the `KOT n · <code>` lines, net of tax, oldest KOT first; read at print time. */
  orderedItems?: OrderedItem[];
};

type OrderedItem = { kotNo: number; businessDate: string; name: string; quantity: number; unitPriceMinor: string; amountMinor: string };

export type InvoiceDocumentLabels = Record<
  | 'tax_invoice' | 'credit_note' | 'copy_of_original' | 'pan' | 'gstin' | 'tax_id' | 'buyer_gstin' | 'buyer_tax_id' | 'invoice_no' | 'credit_note_no' | 'against_invoice' | 'reason' | 'fiscal_year'
  | 'date' | 'date_bs' | 'buyer' | 'buyer_pan' | 'col_date' | 'col_description' | 'col_qty' | 'col_rate' | 'col_amount' | 'subtotal'
  | 'taxable' | 'total' | 'paid' | 'balance' | 'in_words' | 'signature' | 'no_pan'
  | 'orders_title' | 'orders_note' | 'col_kot' | 'col_item' | 'kot_no' | 'kot_total',
  string
>;

const escape = (text: string) => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[c]!);

const HEX = /^#[0-9a-f]{6}$/i;
// A data URI of a raster image only: the logo was type-checked from its bytes when it was saved and read
const LOGO = /^data:image\/(?:png|jpeg|webp);base64,[A-Z0-9+/=]+$/i;

export function invoiceDocumentHtml(data: InvoiceDocumentData, labels: InvoiceDocumentLabels, locale: 'en' | 'ne', branding?: PrintBranding): string {
  const ink = branding?.primaryColor && HEX.test(branding.primaryColor) ? branding.primaryColor : '#18181b';
  const logo = branding?.logoDataUri && LOGO.test(branding.logoDataUri) ? `<img class="logo" src="${branding.logoDataUri}" alt="">` : '';
  const brandFooter = branding?.footer ? `<p class="brand-footer">${escape(branding.footer)}</p>` : '';
  const money = (minor: string) => escape(formatMoney(BigInt(minor), data.currency, locale, { symbol: false }));
  // A registration number named for the market: PAN, GSTIN or tax ID (invoices from before Unit 8.1: PAN)
  const taxIdKind = data.seller.taxIdKind ?? 'pan';
  // The BS date for Nepal (the PAN market) only
  const bs = taxIdKind === 'pan' && isAdInBsRange(data.issuedBusinessDate) ? formatBs(adToBs(data.issuedBusinessDate), { locale }) : '';
  const credit = data.series === 'credit_note';
  const total = BigInt(data.totals.totalMinor);
  const rows = data.lines.map(line => `<tr>
  <td class="num">${escape(formatAd(line.date, locale))}</td>
  <td>${escape(line.description)}${line.code ? ` <span class="muted">${escape(line.code)}</span>` : ''}</td>
  <td class="num r">${line.quantity}</td>
  <td class="num r">${money(line.unitAmountMinor)}</td>
  <td class="num r">${money(line.amountMinor)}</td>
</tr>`).join('\n');
  // The room-service detail (no schema change: from the KOT item snapshots), grouped by KOT
  const kots = new Map<string, OrderedItem[]>();
  for (const item of data.orderedItems ?? []) {
    const key = `${item.businessDate}:${item.kotNo}`;
    kots.set(key, [...(kots.get(key) ?? []), item]);
  }
  const orderRows = [...kots.values()].map((items) => {
    const head = items[0]!;
    const kot = `${escape(labels.kot_no.replace('{n}', String(head.kotNo)))} <span class="muted">${escape(formatAd(head.businessDate, locale))}</span>`;
    const lines = items.map((item, i) => `<tr>
  <td class="num">${i === 0 ? kot : ''}</td>
  <td>${escape(item.name)}</td>
  <td class="num r">${item.quantity}</td>
  <td class="num r">${money(item.unitPriceMinor)}</td>
  <td class="num r">${money(item.amountMinor)}</td>
</tr>`);
    const sum = items.reduce((total, item) => total + BigInt(item.amountMinor), 0n).toString();
    return [...lines, `<tr class="kot-total"><td></td><td colspan="3">${escape(labels.kot_total)}</td><td class="num r">${money(sum)}</td></tr>`].join('\n');
  }).join('\n');
  const orders = orderRows
    ? `<section class="orders">
  <h3>${escape(labels.orders_title)}</h3>
  <p class="muted">${escape(labels.orders_note)}</p>
  <table class="lines">
    <thead><tr><th>${escape(labels.col_kot)}</th><th>${escape(labels.col_item)}</th><th class="r">${escape(labels.col_qty)}</th><th class="r">${escape(labels.col_rate)} (${escape(data.currency)})</th><th class="r">${escape(labels.col_amount)} (${escape(data.currency)})</th></tr></thead>
    <tbody>
${orderRows}
    </tbody>
  </table>
</section>`
    : '';
  // Levies in the taxable amount (Nepal's service charge), the taxable amount, then the output taxes (VAT;
  // CGST and SGST). Invoices issued before Unit 8.1 don't flag them: there the output tax is `VAT`.
  const taxRow = (tax: InvoiceTotals['taxes'][number]) => `<tr><th>${escape(tax.name)}</th><td class="num r">${money(tax.amountMinor)}</td></tr>`;
  const isOutput = (tax: InvoiceTotals['taxes'][number]) => tax.output ?? tax.code === 'VAT';
  const levies = data.totals.taxes.filter(tax => !isOutput(tax)).map(taxRow).join('\n');
  const vat = data.totals.taxes.filter(isOutput).map(taxRow).join('\n');
  const sellerIdLabel = { pan: labels.pan, gstin: labels.gstin, tax_id: labels.tax_id }[taxIdKind];
  const buyerIdLabel = { pan: labels.buyer_pan, gstin: labels.buyer_gstin, tax_id: labels.buyer_tax_id }[taxIdKind];
  // Amount in words reads lakh and crore, so only for rupees; in Nepali only for Nepali rupees
  const words = data.currency === 'NPR' || data.currency === 'INR'
    ? `<section class="words">
  <div class="muted">${escape(labels.in_words)}</div>
  <p lang="en">${escape(amountInWords(total, data.currency, 'en'))}</p>
  ${data.currency === 'NPR' ? `<p lang="ne">${escape(amountInWords(total, data.currency, 'ne'))}</p>` : ''}
</section>`
    : '';
  const settled = !credit && data.totals.paidMinor !== '0'
    ? `<tr><th>${escape(labels.paid)}</th><td class="num r">${money(data.totals.paidMinor)}</td></tr>
<tr><th>${escape(labels.balance)}</th><td class="num r">${money(data.totals.balanceMinor)}</td></tr>`
    : '';

  return `<!DOCTYPE html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<title>${escape(credit ? labels.credit_note : labels.tax_invoice)} ${escape(data.number)}</title>
<style>
  @page { size: A4; margin: 16mm 14mm; }
  * { box-sizing: border-box; }
  body { margin: 0; color: #18181b; background: #fff; font: 10pt/1.5 ui-sans-serif, system-ui, sans-serif; }
  :lang(ne) body, body:lang(ne) { line-height: 1.7; }
  .page { max-width: 182mm; margin: 0 auto; padding: 8mm 0; }
  header { display: flex; justify-content: space-between; gap: 8mm; padding-bottom: 4mm; border-bottom: 1px solid ${ink}; }
  h1 { margin: 0; font-size: 15pt; font-weight: 600; letter-spacing: -0.01em; color: ${ink}; }
  .logo { display: block; max-width: 50mm; max-height: 18mm; margin-bottom: 2mm; object-fit: contain; }
  h2 { margin: 0; font-size: 11pt; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; text-align: right; }
  .muted { color: #71717a; }
  .num { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; font-size: 9pt; }
  .r { text-align: right; }
  .copy { margin-top: 1mm; text-align: right; font-weight: 600; }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm 8mm; padding: 4mm 0; border-bottom: 1px solid #e4e4e7; }
  .meta dl { display: grid; grid-template-columns: max-content 1fr; align-content: start; gap: 0.5mm 4mm; margin: 0; }
  .meta dt { color: #71717a; }
  .meta dd { margin: 0; }
  table { width: 100%; border-collapse: collapse; }
  .lines { margin-top: 4mm; }
  .lines th { font-weight: 500; color: #71717a; text-align: left; border-bottom: 1px solid #18181b; padding: 1.5mm 2mm; }
  .lines th.r { text-align: right; }
  .lines td { padding: 1.5mm 2mm; border-bottom: 1px solid #e4e4e7; vertical-align: top; }
  .sums { width: 80mm; margin: 4mm 0 0 auto; }
  .sums th { text-align: left; font-weight: 400; color: #52525b; padding: 1mm 2mm; }
  .sums td { padding: 1mm 2mm; }
  .sums .grand th, .sums .grand td { font-weight: 600; color: #18181b; border-top: 1px solid #18181b; padding-top: 2mm; }
  .orders { margin-top: 8mm; break-inside: auto; }
  .orders h3 { margin: 0; font-size: 10pt; font-weight: 600; }
  .orders p { margin: 0.5mm 0 0; font-size: 9pt; }
  .orders .lines { margin-top: 2mm; }
  .orders tr { break-inside: avoid; }
  .orders .kot-total td { color: #52525b; border-bottom-color: #a1a1aa; }
  .words { margin-top: 6mm; padding-top: 3mm; border-top: 1px solid #e4e4e7; }
  .words p { margin: 0.5mm 0; }
  .words [lang="ne"] { line-height: 1.7; }
  footer { display: flex; justify-content: flex-end; margin-top: 18mm; }
  footer div { width: 60mm; padding-top: 2mm; border-top: 1px solid #18181b; text-align: center; color: #52525b; }
  .brand-footer { margin: 8mm 0 0; padding-top: 3mm; border-top: 1px solid #e4e4e7; color: #52525b; font-size: 9pt; white-space: pre-line; text-align: center; }
  @media screen { body { background: #fafafa; } .page { background: #fff; margin: 24px auto; padding: 16mm 14mm; border: 1px solid #e4e4e7; } }
</style>
</head>
<body>
<main class="page">
<header>
  <div>
    ${logo}
    <h1>${escape(data.seller.name)}</h1>
    ${data.seller.address ? `<div class="muted">${escape(data.seller.address)}</div>` : ''}
    <div>${escape(sellerIdLabel)} <span class="num">${escape(data.seller.pan ?? labels.no_pan)}</span></div>
  </div>
  <div>
    <h2>${escape(credit ? labels.credit_note : labels.tax_invoice)}</h2>
    ${data.printNo > 1 ? `<div class="copy">${escape(labels.copy_of_original.replace('{n}', String(data.printNo)))}</div>` : ''}
  </div>
</header>
<section class="meta">
  <dl>
    <dt>${escape(labels.buyer)}</dt><dd>${escape(data.buyerName)}</dd>
    <dt>${escape(buyerIdLabel)}</dt><dd class="num">${escape(data.buyerPan ?? '—')}</dd>
    ${credit && data.refNumber ? `<dt>${escape(labels.against_invoice)}</dt><dd class="num">${escape(data.refNumber)}</dd>` : ''}
    ${credit && data.reason ? `<dt>${escape(labels.reason)}</dt><dd>${escape(data.reason)}</dd>` : ''}
  </dl>
  <dl>
    <dt>${escape(credit ? labels.credit_note_no : labels.invoice_no)}</dt><dd class="num">${escape(data.number)}</dd>
    <dt>${escape(labels.fiscal_year)}</dt><dd class="num">${escape(data.fiscalYear)}</dd>
    <dt>${escape(labels.date)}</dt><dd class="num">${escape(formatAd(data.issuedBusinessDate, locale))}</dd>
    ${bs ? `<dt>${escape(labels.date_bs)}</dt><dd class="num">${escape(bs)}</dd>` : ''}
  </dl>
</section>
<table class="lines">
  <thead><tr><th>${escape(labels.col_date)}</th><th>${escape(labels.col_description)}</th><th class="r">${escape(labels.col_qty)}</th><th class="r">${escape(labels.col_rate)} (${escape(data.currency)})</th><th class="r">${escape(labels.col_amount)} (${escape(data.currency)})</th></tr></thead>
  <tbody>
${rows}
  </tbody>
</table>
<table class="sums">
  <tr><th>${escape(labels.subtotal)}</th><td class="num r">${money(data.totals.netMinor)}</td></tr>
  ${levies}
  <tr><th>${escape(labels.taxable)}</th><td class="num r">${money(data.totals.taxableMinor)}</td></tr>
  ${vat}
  <tr class="grand"><th>${escape(labels.total)} (${escape(data.currency)})</th><td class="num r">${money(data.totals.totalMinor)}</td></tr>
  ${settled}
</table>
${words}
${orders}
<footer><div>${escape(labels.signature)}</div></footer>
${brandFooter}
</main>
</body>
</html>
`;
}
