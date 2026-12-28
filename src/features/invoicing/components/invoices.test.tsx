import type { InvoiceRow } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { Invoices } from './Invoices';
import '@/styles/global.css';

const refresh = vi.fn();
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => ({ refresh }),
  getPathname: ({ href }: { href: string }) => href,
}));

const W1 = '00000000-0000-4000-8000-0000000000a1';
const W2 = '00000000-0000-4000-8000-0000000000a2';
const I1 = '00000000-0000-4000-8000-0000000000b1';
const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000099' };
const windows = [
  { id: W1, windowNo: 1, payeeName: 'Asha Gurung', payeePan: null },
  { id: W2, windowNo: 2, payeeName: 'Everest Treks', payeePan: '600000001' },
];
const row = (extra: Partial<InvoiceRow> = {}): InvoiceRow => ({
  id: I1,
  series: 'invoice',
  number: '2083/84-000001',
  folioId: W1,
  buyerName: 'Asha Gurung',
  buyerPan: null,
  issuedBusinessDate: '2026-12-07',
  totalMinor: '1243000',
  printCount: 0,
  pdfReady: true,
  related: null,
  cbms: null,
  ...extra,
});
const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const actions = (extra: object = {}) => ({ issue: vi.fn(), creditNote: vi.fn(), print: vi.fn(), ...extra });

describe('Invoices (Unit 4.8)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows where each Nepal document is with IRD\'s CBMS (Unit 11.1)', async () => {
    await render(wrap(
      <Invoices
        invoices={[
          row({ cbms: { status: 'synced', reason: null } }),
          row({ id: 'i2', number: '2083/84-000002', cbms: { status: 'failed', reason: 'not_configured' } }),
          row({ id: 'i3', number: '2083/84-000003' }),
        ]}
        windows={windows}
        currency="NPR"
        property={property}
        can={{ issue: true, creditNote: false }}
        actions={actions()}
      />,
    ));

    await expect.element(page.getByRole('row').filter({ hasText: '2083/84-000001' }).first()).toHaveTextContent('In CBMS');
    await expect.element(page.getByRole('row').filter({ hasText: '2083/84-000002' }).first()).toHaveTextContent('Not in CBMS');
    // Before CBMS sync, or outside Nepal: nothing is said
    await expect.element(page.getByRole('row').filter({ hasText: '2083/84-000003' }).first()).not.toHaveTextContent('CBMS');
  });

  it('lists invoices and credit notes with what cancelled what', async () => {
    await render(wrap(
      <Invoices
        invoices={[
          row({ related: 'CN-2083/84-000001', printCount: 2 }),
          row({ id: 'c1', series: 'credit_note', number: 'CN-2083/84-000001', totalMinor: '-1243000', related: '2083/84-000001', pdfReady: false }),
          row({ id: 'i2', number: '2083/84-000002', folioId: W2, buyerName: 'Everest Treks', buyerPan: '600000001' }),
        ]}
        windows={windows}
        currency="NPR"
        property={property}
        can={{ issue: true, creditNote: false }}
        actions={actions()}
      />,
    ));

    const first = page.getByRole('row').filter({ hasText: '2083/84-000001' }).first();

    await expect.element(first).toHaveTextContent('Cancelled by CN-2083/84-000001');
    await expect.element(first).toHaveTextContent('Printed 2 times');
    await expect.element(page.getByRole('row').filter({ hasText: 'Credit note for 2083/84-000001' })).toHaveTextContent('-NPR 12,430.00');
    await expect.element(page.getByRole('row').filter({ hasText: 'Everest Treks' })).toHaveTextContent('Window 2 · PAN 600000001');
    await expect.element(page.getByRole('button', { name: 'The PDF of CN-2083/84-000001 isn\'t ready yet' })).toBeDisabled();
    // Without invoice.credit_note there is no credit note button
    await expect.element(page.getByRole('button', { name: /Issue a credit note/ })).not.toBeInTheDocument();
  });

  it('issues an invoice for the chosen window, buyer defaulting to its payee', async () => {
    const issue = vi.fn()
      .mockResolvedValueOnce({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { folioId: ['nothing_to_invoice'] } } })
      .mockResolvedValueOnce({ ok: true, data: { id: 'i9', number: '2083/84-000009', totalMinor: '100' } });
    await render(wrap(<Invoices invoices={[]} windows={windows} currency="NPR" property={property} can={{ issue: true, creditNote: true }} actions={actions({ issue })} />));

    await expect.element(page.getByText(/No invoices yet/)).toBeVisible();

    await page.getByRole('button', { name: 'Issue invoice' }).click();
    await page.getByLabelText('Window').selectOptions(W2);

    await expect.element(page.getByText('Leave empty to bill Everest Treks.')).toBeVisible();
    await expect.element(page.getByText('Leave empty to use 600000001.')).toBeVisible();

    // A PAN is checked before anything is sent
    await page.getByLabelText('Buyer\'s PAN').fill('1234');
    await page.getByRole('dialog').getByRole('button', { name: 'Issue invoice' }).click();

    await expect.element(page.getByText('A PAN is 9 digits.')).toBeVisible();
    expect(issue).not.toHaveBeenCalled();

    await page.getByLabelText('Buyer\'s PAN').fill('');
    await page.getByRole('dialog').getByRole('button', { name: 'Issue invoice' }).click();

    await expect.element(page.getByRole('dialog').getByRole('alert')).toHaveTextContent('Everything on this window is already invoiced.');

    await page.getByRole('dialog').getByRole('button', { name: 'Issue invoice' }).click();

    expect(issue).toHaveBeenLastCalledWith(expect.objectContaining({ ...property, input: { folioId: W2, buyerName: null, buyerPan: null } }));
    await expect.element(page.getByText('Invoice 2083/84-000009 issued.')).toBeVisible();
  });

  it('cancels an invoice by a credit note with a reason', async () => {
    const creditNote = vi.fn().mockResolvedValue({ ok: true, data: { id: 'c1', number: 'CN-2083/84-000001' } });
    await render(wrap(<Invoices invoices={[row()]} windows={windows} currency="NPR" property={property} can={{ issue: false, creditNote: true }} actions={actions({ creditNote })} />));

    await page.getByRole('button', { name: 'Issue a credit note for 2083/84-000001' }).click();

    await expect.element(page.getByRole('dialog')).toHaveTextContent('NPR 12,430.00');

    await page.getByLabelText('Reason').fill('Wrong guest');
    await page.getByRole('button', { name: 'Issue credit note' }).click();

    expect(creditNote).toHaveBeenCalledWith(expect.objectContaining({ input: { invoiceId: I1, reason: 'Wrong guest' } }));
    await expect.element(page.getByText('Credit note CN-2083/84-000001 issued. 2083/84-000001 is cancelled and its charges reversed.')).toBeVisible();
  });

  it('counts a print, then opens the print view in the tab it opened', async () => {
    const tab = { location: { href: '' }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    const print = vi.fn()
      .mockResolvedValueOnce({ ok: true, data: { printNo: 2, url: null } })
      .mockResolvedValueOnce({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { invoiceId: ['pdf_pending'] } } });
    await render(wrap(<Invoices invoices={[row()]} windows={windows} currency="NPR" property={property} can={{ issue: false, creditNote: false }} actions={actions({ print })} />));

    await page.getByRole('button', { name: 'Print 2083/84-000001' }).click();

    await expect.element(page.getByText('Opened 2083/84-000001 for printing, marked as copy #2.')).toBeVisible();
    expect(print).toHaveBeenCalledWith(expect.objectContaining({ input: { invoiceId: I1, pdf: false } }));
    expect(tab.location.href).toBe(`/dashboard/pokhara/invoices/${I1}/print?print=1`);

    await page.getByRole('button', { name: 'Download 2083/84-000001 as PDF' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('The PDF isn\'t ready yet.');
    expect(tab.close).toHaveBeenCalled();
  });
});
