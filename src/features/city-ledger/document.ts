import type { PrintBranding } from '@/features/tenancy';
import type { AgingBucket } from '@/utils/aging';
import type { TaxIdKind } from '@/utils/markets';
import { daysBetween } from '@/utils/BusinessDate';
import { formatMoney } from '@/utils/money';
import { formatAd } from '@/utils/nepali-date';

// A company account's statement (Unit 11.3): one self-contained HTML document, for the print view in the app
// and for the worker, which prints it to PDF and emails it. Pure: no server-only, no React, no next/*. Labels
// come from the `StatementDocument` locale namespace. Styled like the invoice (Unit 4.8).

export type StatementData = {
  asOf: string;
  currency: string;
  seller: { name: string; address: string | null; taxId: string | null; taxIdKind: TaxIdKind };
  account: { name: string; taxId: string | null; address: string | null; contactName: string | null; paymentTermsDays: number };
  /**
   * Open items as of the date, oldest first; money as minor-unit strings. `creditMinor`: an agency's
   * commission on the item, credited until it is written off (Unit 12.2); "0" for anyone else.
   */
  items: Array<{ date: string; dueDate: string; description: string; amountMinor: string; openMinor: string; creditMinor: string }>;
  /** Σ item credits: what the agency deducts from the total due. "0" when none. */
  commissionMinor: string;
  /** Payments of the 90 days up to the date, newest first. */
  payments: Array<{ date: string; method: 'cash' | 'card_terminal' | 'bank' | 'khalti' | 'fonepay' | 'other' | 'stripe' | 'razorpay'; reference: string | null; amountMinor: string }>;
  aging: Record<AgingBucket | 'total', string>;
};

export type StatementDocumentLabels = Record<
  | 'statement' | 'as_of' | 'account' | 'contact' | 'terms' | 'terms_days' | 'pan' | 'gstin' | 'tax_id'
  | 'open_items' | 'col_date' | 'col_reference' | 'col_due' | 'col_days' | 'col_amount' | 'col_open'
  | 'no_items' | 'aging' | 'days_0_30' | 'days_31_60' | 'days_61_90' | 'days_90_plus' | 'total_due'
  | 'payments' | 'no_payments' | 'col_method' | 'overdue' | 'col_commission' | 'less_commission' | 'net_due'
  | 'method_cash' | 'method_card_terminal' | 'method_bank' | 'method_khalti' | 'method_fonepay' | 'method_other' | 'method_stripe' | 'method_razorpay',
  string
>;

const escape = (text: string) => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[c]!);

const HEX = /^#[0-9a-f]{6}$/i;
const LOGO = /^data:image\/(?:png|jpeg|webp);base64,[A-Z0-9+/=]+$/i;

export function statementDocumentHtml(data: StatementData, labels: StatementDocumentLabels, locale: 'en' | 'ne', branding?: PrintBranding): string {
  const ink = branding?.primaryColor && HEX.test(branding.primaryColor) ? branding.primaryColor : '#18181b';
  const logo = branding?.logoDataUri && LOGO.test(branding.logoDataUri) ? `<img class="logo" src="${branding.logoDataUri}" alt="">` : '';
  const brandFooter = branding?.footer ? `<p class="brand-footer">${escape(branding.footer)}</p>` : '';
  const money = (minor: string) => escape(formatMoney(BigInt(minor), data.currency, locale, { symbol: false }));
  const date = (iso: string) => escape(formatAd(iso, locale));
  const idLabel = { pan: labels.pan, gstin: labels.gstin, tax_id: labels.tax_id }[data.seller.taxIdKind];
  const commission = BigInt(data.commissionMinor) > 0n;
  const credit = (minor: string) => (BigInt(minor) > 0n ? `−${money(minor)}` : '');
  const rows = data.items.map((item) => {
    const overdue = item.dueDate < data.asOf;
    return `<tr>
  <td class="num">${date(item.date)}</td>
  <td>${escape(item.description)}</td>
  <td class="num">${date(item.dueDate)}${overdue ? ` <span class="flag">${escape(labels.overdue)}</span>` : ''}</td>
  <td class="num r">${daysBetween(item.date, data.asOf)}</td>
  <td class="num r">${money(item.amountMinor)}</td>
  ${commission ? `<td class="num r">${credit(item.creditMinor)}</td>` : ''}
  <td class="num r">${money(item.openMinor)}</td>
</tr>`;
  }).join('\n');
  const payments = data.payments.map(p => `<tr>
  <td class="num">${date(p.date)}</td>
  <td>${escape(labels[`method_${p.method}`])}${p.reference ? ` <span class="muted num">${escape(p.reference)}</span>` : ''}</td>
  <td class="num r">${money(p.amountMinor)}</td>
</tr>`).join('\n');
  const buckets = (['days_0_30', 'days_31_60', 'days_61_90', 'days_90_plus'] as const)
    .map(bucket => `<div><dt>${escape(labels[bucket])}</dt><dd class="num">${money(data.aging[bucket])}</dd></div>`)
    .join('\n');

  return `<!DOCTYPE html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<title>${escape(labels.statement)} · ${escape(data.account.name)} · ${escape(data.asOf)}</title>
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
  h3 { margin: 6mm 0 2mm; font-size: 10pt; font-weight: 600; }
  .muted { color: #71717a; }
  .num { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-variant-numeric: tabular-nums; font-size: 9pt; }
  .r { text-align: right; }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 4mm 8mm; padding: 4mm 0; border-bottom: 1px solid #e4e4e7; }
  .meta dl { display: grid; grid-template-columns: max-content 1fr; align-content: start; gap: 0.5mm 4mm; margin: 0; }
  .meta dt { color: #71717a; }
  .meta dd { margin: 0; }
  table { width: 100%; border-collapse: collapse; }
  th { font-weight: 500; color: #71717a; text-align: left; border-bottom: 1px solid #18181b; padding: 1.5mm 2mm; }
  th.r { text-align: right; }
  td { padding: 1.5mm 2mm; border-bottom: 1px solid #e4e4e7; vertical-align: top; }
  .flag { font-family: ui-sans-serif, system-ui, sans-serif; font-size: 8pt; font-weight: 600; color: #b91c1c; }
  .aging { display: grid; grid-template-columns: repeat(4, 1fr) 1.2fr; margin: 6mm 0 0; border: 1px solid #e4e4e7; }
  .aging div { padding: 2mm 3mm; border-right: 1px solid #e4e4e7; }
  .aging div:last-child { border-right: 0; }
  .aging dt { color: #71717a; font-size: 9pt; }
  .aging dd { margin: 0.5mm 0 0; }
  .aging .due dt, .aging .due dd { font-weight: 600; color: #18181b; }
  .net { display: grid; grid-template-columns: 1fr max-content; gap: 1mm 6mm; width: 70mm; margin: 3mm 0 0 auto; }
  .net dt { color: #71717a; }
  .net dd { margin: 0; text-align: right; }
  .net .due { font-weight: 600; color: #18181b; }
  .empty { padding: 3mm 2mm; color: #71717a; border-bottom: 1px solid #e4e4e7; }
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
    ${data.seller.taxId ? `<div>${escape(idLabel)} <span class="num">${escape(data.seller.taxId)}</span></div>` : ''}
  </div>
  <div><h2>${escape(labels.statement)}</h2></div>
</header>
<section class="meta">
  <dl>
    <dt>${escape(labels.account)}</dt><dd>${escape(data.account.name)}</dd>
    ${data.account.taxId ? `<dt>${escape(idLabel)}</dt><dd class="num">${escape(data.account.taxId)}</dd>` : ''}
    ${data.account.address ? `<dt></dt><dd class="muted">${escape(data.account.address)}</dd>` : ''}
    ${data.account.contactName ? `<dt>${escape(labels.contact)}</dt><dd>${escape(data.account.contactName)}</dd>` : ''}
  </dl>
  <dl>
    <dt>${escape(labels.as_of)}</dt><dd class="num">${date(data.asOf)}</dd>
    <dt>${escape(labels.terms)}</dt><dd>${escape(labels.terms_days.replace('{days}', String(data.account.paymentTermsDays)))}</dd>
  </dl>
</section>
<dl class="aging">
${buckets}
<div class="due"><dt>${escape(labels.total_due)} (${escape(data.currency)})</dt><dd class="num">${money(data.aging.total)}</dd></div>
</dl>
${commission
  ? `<dl class="net">
<dt>${escape(labels.less_commission)}</dt><dd class="num">${credit(data.commissionMinor)}</dd>
<dt class="due">${escape(labels.net_due)} (${escape(data.currency)})</dt><dd class="num due">${money((BigInt(data.aging.total) - BigInt(data.commissionMinor)).toString())}</dd>
</dl>`
  : ''}
<h3>${escape(labels.open_items)}</h3>
${data.items.length === 0
  ? `<p class="empty">${escape(labels.no_items)}</p>`
  : `<table>
  <thead><tr><th>${escape(labels.col_date)}</th><th>${escape(labels.col_reference)}</th><th>${escape(labels.col_due)}</th><th class="r">${escape(labels.col_days)}</th><th class="r">${escape(labels.col_amount)}</th>${commission ? `<th class="r">${escape(labels.col_commission)}</th>` : ''}<th class="r">${escape(labels.col_open)}</th></tr></thead>
  <tbody>
${rows}
  </tbody>
</table>`}
<h3>${escape(labels.payments)}</h3>
${data.payments.length === 0
  ? `<p class="empty">${escape(labels.no_payments)}</p>`
  : `<table>
  <thead><tr><th>${escape(labels.col_date)}</th><th>${escape(labels.col_method)}</th><th class="r">${escape(labels.col_amount)}</th></tr></thead>
  <tbody>
${payments}
  </tbody>
</table>`}
${brandFooter}
</main>
</body>
</html>
`;
}
