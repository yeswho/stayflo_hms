import type { BillFormOptions, BillView, VendorDetail as Detail, ExpenseView, VendorRow } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import messages from '@/locales/en.json';
import { BillForm } from './BillForm';
import { VendorDetail } from './VendorDetail';
import { Vendors } from './Vendors';
import '@/styles/global.css';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; children: React.ReactNode }) => <a href={props.href}>{props.children}</a>,
}));

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const ID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const property = { propertySlug: 'pokhara', propertyId: ID(99) };
const ok = (data: object = {}) => vi.fn().mockResolvedValue({ ok: true, data });
const aging = { days_0_30: '1130000', days_31_60: '0', days_61_90: '0', days_90_plus: '0', total: '1130000' };
const options: BillFormOptions = {
  accounts: [
    { id: ID(50), code: '5400', name: 'Food cost', type: 'expense' },
    { id: ID(51), code: '5600', name: 'Utilities', type: 'expense' },
    { id: ID(52), code: '1300', name: 'Inventory', type: 'asset' },
  ],
  vatBps: 1300,
  tdsTypes: [{ id: ID(60), name: 'Service fee (VAT-registered payee)', rateBps: 150 }],
  categories: [],
  stockItems: [],
  stores: [],
  inventoryAccountId: ID(52),
  events: [],
};
const sabji: VendorRow = { id: ID(1), name: 'Sabji Mandi Suppliers', taxId: '600000001', vatRegistered: true, contactName: 'Ram', phone: '9800000000', email: null, address: null, paymentTermsDays: 15, defaultAccountId: ID(50), isActive: true, balanceMinor: '1130000', overdueMinor: '0' };
const gas: VendorRow = { ...sabji, id: ID(2), name: 'Pokhara Gas Dealer', taxId: null, vatRegistered: false, defaultAccountId: ID(51), balanceMinor: '0', isActive: false };
const bill: BillView = {
  id: ID(10),
  billNumber: 'SM-204',
  billDate: '2026-12-20',
  dueDate: '2027-01-04',
  subtotalMinor: '1000000',
  vatMinor: '130000',
  totalMinor: '1130000',
  paidMinor: '0',
  creditedMinor: '0',
  openMinor: '1130000',
  cancelled: false,
  overdue: false,
  ageDays: 12,
  note: null,
  attachmentKey: null,
  lines: [{ lineNo: 1, accountId: ID(50), account: 'Food cost', description: 'Vegetables', quantity: '40', unitPriceMinor: '25000', amountMinor: '1000000', vatMinor: '130000' }],
};
const detail: Detail = { vendor: sabji, aging, bills: [bill], payments: [], credits: [], spot: { rows: [], more: false, count: 0, totalMinor: '0' }, options };
const none = { save: null, record: null, pay: null, credit: null, cancel: null };

describe('vendors list (Unit 15.1)', () => {
  it('shows what each vendor is owed, marks VAT and inactive vendors, and opens a new vendor in a sheet', async () => {
    const save = ok({ id: ID(3) });
    await render(wrap(<Vendors vendors={[sabji, gas]} aging={aging} options={options} businessDate="2027-01-01" currency="NPR" property={property} save={save} record={ok()} />));

    await expect.element(page.getByRole('link', { name: 'Sabji Mandi Suppliers' })).toHaveAttribute('href', `/dashboard/pokhara/vendors/${ID(1)}`);
    await expect.element(page.getByText('Inactive')).toBeVisible();
    await expect.element(page.getByRole('term').filter({ hasText: 'Owed' })).toBeVisible();

    await page.getByRole('button', { name: 'New vendor' }).click();
    await page.getByLabelText('Name').fill('Lakeside Laundry');
    await page.getByRole('button', { name: 'Add vendor' }).click();

    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());

    expect(save.mock.calls[0]![0]).toMatchObject({ propertySlug: 'pokhara', input: { id: null, name: 'Lakeside Laundry', vatRegistered: false, taxId: null, paymentTermsDays: 30, defaultAccountId: null } });

    await vi.waitFor(() => expect(router.push).toHaveBeenCalledWith(`/dashboard/pokhara/vendors/${ID(3)}`));
  });

  it('explains that a VAT-registered vendor needs its PAN', async () => {
    const save = vi.fn().mockResolvedValue({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'x', fieldErrors: { taxId: ['required_for_vat'] } } });
    await render(wrap(<Vendors vendors={[sabji]} aging={aging} options={options} businessDate="2027-01-01" currency="NPR" property={property} save={save} record={null} />));

    await page.getByRole('button', { name: 'New vendor' }).click();
    await page.getByLabelText('Name').fill('Himal Traders');
    await page.getByRole('checkbox', { name: /VAT registered/ }).click();
    await page.getByRole('button', { name: 'Add vendor' }).click();

    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());

    expect(save.mock.calls[0]![0]).toMatchObject({ input: { vatRegistered: true, taxId: null } });
    await expect.element(page.getByText('A VAT-registered vendor needs its PAN.')).toBeVisible();
  });

  it('teaches the first step when there are no vendors, and offers nothing to change without permission', async () => {
    await render(wrap(<Vendors vendors={[]} aging={{ ...aging, total: '0' }} options={options} businessDate="2027-01-01" currency="NPR" property={property} save={null} record={null} />));

    await expect.element(page.getByText('No vendors yet')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'New vendor' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Record bill' })).not.toBeInTheDocument();
  });
});

describe('recording a bill (Unit 15.1)', () => {
  it('fills the VAT from the rate for a VAT-registered vendor, totals live, and keeps a typed-over VAT', async () => {
    const record = ok({ totalMinor: '1130000' });
    await render(wrap(<VendorDetail detail={detail} businessDate="2027-01-01" currency="NPR" property={property} actions={{ ...none, record }} />));

    await page.getByRole('button', { name: 'Record bill' }).click();
    await page.getByLabelText('Bill number').fill('SM-205');
    await page.getByLabelText('Description').fill('Tomatoes');
    await page.getByLabelText('Qty').fill('10.5');
    await page.getByLabelText('Unit price').fill('80');

    // 10.5 × 80 = 840, VAT 13% = 109.20
    await expect.element(page.getByLabelText('VAT', { exact: true })).toHaveValue('109.20');
    await expect.element(page.getByRole('definition').filter({ hasText: '949.20' })).toBeVisible();

    await page.getByLabelText('VAT', { exact: true }).fill('109');
    await page.getByRole('button', { name: 'Record bill' }).last().click();

    await vi.waitFor(() => expect(record).toHaveBeenCalledOnce());

    expect(record.mock.calls[0]![0]).toMatchObject({
      input: { vendorId: ID(1), billNumber: 'SM-205', billDate: '2027-01-01', dueDate: null, lines: [{ accountId: ID(50), description: 'Tomatoes', quantity: '10.5', unitPrice: '80', vat: '109' }] },
    });
  });

  it('names the line whose VAT the server refused', async () => {
    const record = vi.fn().mockResolvedValue({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'x', fieldErrors: { 'lines.0.vat': ['off_rate'] } } });
    await render(wrap(<VendorDetail detail={detail} businessDate="2027-01-01" currency="NPR" property={property} actions={{ ...none, record }} />));

    await page.getByRole('button', { name: 'Record bill' }).click();
    await page.getByLabelText('Bill number').fill('SM-206');
    await page.getByLabelText('Description').fill('Onions');
    await page.getByLabelText('Unit price').fill('100');
    await page.getByRole('button', { name: 'Record bill' }).last().click();

    await expect.element(page.getByText('That isn\'t the VAT rate on this amount. Check the paper bill.')).toBeVisible();
  });
});

describe('a vendor (Unit 15.1)', () => {
  it('pays with TDS on the bills\' amount before VAT and shows what the vendor receives', async () => {
    const pay = ok({ amountMinor: '1130000' });
    await render(wrap(<VendorDetail detail={detail} businessDate="2027-01-01" currency="NPR" property={property} actions={{ ...none, pay }} />));

    await page.getByRole('button', { name: 'Record payment' }).click();
    await page.getByLabelText('Reference').fill('NIC-7781');
    await page.getByLabelText('TDS withheld').selectOptions(ID(60));

    // 1.5% of 10,000 before VAT = 150; the vendor gets 11,300 − 150
    await expect.element(page.getByLabelText('TDS on (NPR)')).toHaveValue('10000.00');
    await expect.element(page.getByRole('definition').filter({ hasText: '11,150' })).toBeVisible();

    await page.getByRole('button', { name: 'Record payment' }).last().click();

    await vi.waitFor(() => expect(pay).toHaveBeenCalledOnce());

    expect(pay.mock.calls[0]![0]).toMatchObject({ input: { vendorId: ID(1), method: 'bank', amount: '11300.00', reference: 'NIC-7781', tdsTypeId: ID(60), tdsBase: '10000.00' } });
  });

  it('lists what was paid to the vendor on the spot, apart from what it is owed', async () => {
    const spent = (extra: Partial<ExpenseView>): ExpenseView => ({ id: ID(70), businessDate: '2026-12-30', categoryId: ID(50), category: 'Groceries and vegetables', categoryNe: null, totalMinor: '30000', vatMinor: '0', method: 'cash', description: 'Meat for dinner', payee: 'Sabji Mandi', payeeTaxId: null, reference: null, note: null, receiptKey: null, recordedById: 'user_fd', recordedBy: 'Sita', createdAt: '2026-12-30T10:00:00Z', status: 'recorded', reason: null, ...extra });
    await render(wrap(<VendorDetail detail={{ ...detail, spot: { rows: [spent({}), spent({ id: ID(71), description: 'Chicken', status: 'reversed', totalMinor: '40000' })], more: false, count: 1, totalMinor: '30000' } }} businessDate="2027-01-01" currency="NPR" property={property} actions={none} />));
    const section = page.getByRole('region', { name: 'Paid on the spot' });

    // The total leaves out the reversed one
    await expect.element(section.getByText(/spent in 1 expense/)).toHaveTextContent('NPR 300.00 spent in 1 expense');
    await expect.element(section.getByRole('row').filter({ hasText: 'Chicken' })).toHaveTextContent('Reversed');
    await expect.element(section.getByRole('link', { name: '30 Dec 2026' }).first()).toHaveAttribute('href', '/dashboard/pokhara/expenses?date=2026-12-30');
  });

  it('says when nothing was paid to the vendor on the spot', async () => {
    await render(wrap(<VendorDetail detail={detail} businessDate="2027-01-01" currency="NPR" property={property} actions={none} />));

    await expect.element(page.getByText('Nothing paid to this vendor on the spot yet.')).toBeVisible();
  });

  it('opens a bill to its lines, and offers a credit note or a cancel only with permission', async () => {
    await render(wrap(<VendorDetail detail={detail} businessDate="2027-01-01" currency="NPR" property={property} actions={none} />));

    await expect.element(page.getByRole('button', { name: /Cancel bill/ })).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: /credit note/ })).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'SM-204' }).click();

    await expect.element(page.getByRole('button', { name: 'SM-204' })).toHaveAttribute('aria-expanded', 'true');
    await expect.element(page.getByRole('cell', { name: 'Vegetables' })).toBeVisible();
  });

  it('cancels a bill with a reason, and explains a bill that was paid meanwhile', async () => {
    const cancel = vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { billId: ['settled'] } } });
    await render(wrap(<VendorDetail detail={detail} businessDate="2027-01-01" currency="NPR" property={property} actions={{ ...none, cancel }} />));

    await page.getByRole('button', { name: 'Cancel bill SM-204' }).click();
    await page.getByLabelText('Reason').fill('Entered twice');
    await page.getByRole('button', { name: 'Cancel bill', exact: true }).click();

    await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());

    expect(cancel.mock.calls[0]![0]).toMatchObject({ input: { billId: ID(10), reason: 'Entered twice' } });

    await expect.element(page.getByText(/has payments or credit notes now/)).toBeVisible();
  });
});

describe('a bill line received into a store (Unit 15.4)', () => {
  it('charges a stock item to Inventory and sends its store', async () => {
    const options: BillFormOptions = {
      accounts: [{ id: ID(50), code: '5400', name: 'Food cost', type: 'expense' }, { id: ID(52), code: '1300', name: 'Inventory', type: 'asset' }],
      vatBps: 1300,
      tdsTypes: [],
      categories: [],
      stockItems: [{ id: ID(10), name: 'Rice', nameNe: null, unit: 'kg' }],
      stores: [{ id: ID(1), name: 'Main store', nameNe: null }, { id: ID(2), name: 'Bar', nameNe: null }],
      inventoryAccountId: ID(52),
      events: [],
    };
    const seller: VendorRow = { id: ID(30), name: 'Annapurna Traders', taxId: null, vatRegistered: false, contactName: null, phone: null, email: null, address: null, paymentTermsDays: 30, defaultAccountId: ID(50), isActive: true, balanceMinor: '0', overdueMinor: '0' };
    const record = vi.fn().mockResolvedValue({ ok: true, data: { totalMinor: '600000' } });
    await render(wrap(
      <Sheet open>
        <SheetContent className="w-full overflow-y-auto">
          <BillForm vendors={[seller]} vendorId={ID(30)} options={options} businessDate="2027-01-10" currency="NPR" property={property} record={record} submissionKey="k" onDone={() => {}} />
        </SheetContent>
      </Sheet>,
    ));

    await page.getByLabelText('Bill number').fill('AT-1');
    await page.getByLabelText('Account').click();
    await userEvent.keyboard('rice');
    await page.getByRole('option', { name: /^Rice/ }).click();

    await expect.element(page.getByLabelText('Description')).toHaveValue('Rice');

    await page.getByLabelText('Received into').selectOptions(ID(2));
    await page.getByLabelText('Quantity (kg)').fill('50');
    await page.getByLabelText('Price').fill('120');
    await page.getByRole('button', { name: 'Record bill' }).click();

    await vi.waitFor(() => expect(record).toHaveBeenCalledOnce());

    expect(record.mock.calls[0]![0].input.lines[0]).toMatchObject({ accountId: ID(52), expenseCategoryId: null, stockItemId: ID(10), storeId: ID(2), quantity: '50', unitPrice: '120' });
  });
});
