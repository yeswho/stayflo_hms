import type { BillFormOptions, ExpenseSettingsView, ExpensesView, ExpenseView, VendorRow } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import en from '@/locales/en.json';
import ne from '@/locales/ne.json';
import { BillForm } from './BillForm';
import { Expenses } from './Expenses';
import { ExpenseSettings } from './ExpenseSettings';
import '@/styles/global.css';

// Finance → Expenses and its settings (Unit 15.2): the desk's quick add, the approval list, reversing, the
// filters, categories on a bill line, and Nepali.

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; children: React.ReactNode }) => <a href={props.href}>{props.children}</a>,
}));

const wrap = (node: React.ReactNode, locale: 'en' | 'ne' = 'en') => <NextIntlClientProvider locale={locale} messages={locale === 'en' ? en : ne}>{node}</NextIntlClientProvider>;
const ID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const property = { propertySlug: 'pokhara', propertyId: ID(99) };
const ok = (data: object = {}) => vi.fn().mockResolvedValue({ ok: true, data });
const TODAY = '2027-01-10';
const categories = [
  { id: ID(1), name: 'Transport and taxi', nameNe: 'यातायात र ट्याक्सी', accountId: ID(50) },
  { id: ID(2), name: 'Guest and cleaning supplies', nameNe: 'पाहुना र सरसफाइ सामग्री', accountId: ID(51) },
];
const expense = (extra: Partial<ExpenseView> = {}): ExpenseView => ({
  id: ID(20),
  businessDate: TODAY,
  categoryId: ID(1),
  category: 'Transport and taxi',
  categoryNe: 'यातायात र ट्याक्सी',
  totalMinor: '120000',
  vatMinor: '0',
  method: 'cash',
  description: null,
  payee: 'Taxi to the bank',
  payeeTaxId: null,
  reference: null,
  note: null,
  receiptKey: null,
  recordedById: 'user_fd',
  recordedBy: 'Sita',
  createdAt: '2027-01-10T04:15:00Z',
  status: 'recorded',
  reason: null,
  ...extra,
});
const view = (extra: Partial<ExpensesView> = {}): ExpensesView => ({
  date: TODAY,
  day: [expense(), expense({ id: ID(21), categoryId: ID(2), category: 'Guest and cleaning supplies', categoryNe: null, payee: 'Bhatbhateni', method: 'bank', totalMinor: '226000', vatMinor: '26000', recordedById: 'user_gm', recordedBy: 'Hari' })],
  waiting: [expense({ id: ID(22), payee: 'Plumber', totalMinor: '700000', status: 'waiting' })],
  categories,
  vendors: [{ id: ID(30), name: 'Sabji Mandi', vatRegistered: false, taxId: null }],
  limitMinor: '500000',
  vatBps: 1300,
  events: [],
  ...extra,
});
const props = (extra: object = {}) => ({
  view: view(),
  businessDate: TODAY,
  currency: 'NPR',
  timezone: 'Asia/Kathmandu',
  userId: 'user_fd',
  property,
  canApprove: false,
  record: ok({ totalMinor: '120000', needsApproval: false }),
  decide: null,
  reverse: ok(),
  requestUpload: null,
  openReceipt: vi.fn().mockResolvedValue(null),
  ...extra,
});

describe('expenses (Unit 15.2)', () => {
  it('shows the day\'s spending, what left the cash drawer, and what waits for approval', async () => {
    await render(wrap(<Expenses {...props()} />));

    await expect.element(page.getByRole('term').filter({ hasText: 'Spent' })).toBeVisible();
    // 1,200 + 2,260 spent; 1,200 of it in cash; 260 VAT to claim; 7,000 waiting
    await expect.element(page.getByRole('definition').filter({ hasText: '3,460' })).toBeVisible();
    await expect.element(page.getByRole('definition').filter({ hasText: '7,000' })).toBeVisible();
    await expect.element(page.getByRole('heading', { name: 'Waiting for approval' })).toBeVisible();
    // The desk sees what waits but can't decide it
    await expect.element(page.getByRole('button', { name: 'Approve', exact: true })).not.toBeInTheDocument();
  });

  it('names each expense by what it was for, with the category and who was paid beneath', async () => {
    await render(wrap(<Expenses {...props({ view: view({ day: [expense({ description: 'Meat for dinner', category: 'Groceries and vegetables', payee: 'Ram Meat Shop' }), expense({ id: ID(23) })] }) })} />));

    await expect.element(page.getByRole('button', { name: /^Meat for dinner/ })).toHaveTextContent('Groceries and vegetables · Ram Meat Shop');
    // One recorded before it was asked keeps its old name
    await expect.element(page.getByRole('button', { name: /^Taxi to the bank/ })).toBeVisible();

    await page.getByRole('button', { name: /^Meat for dinner/ }).click();

    await expect.element(page.getByRole('dialog').getByRole('heading', { name: 'Meat for dinner' })).toBeVisible();
  });

  it('records a taxi fare amount first, with a category chip and the method', async () => {
    const record = ok({ totalMinor: '120000', needsApproval: false });
    await render(wrap(<Expenses {...props({ record })} />));

    await page.getByRole('button', { name: 'Record expense' }).click();

    await expect.element(page.getByLabelText('Amount paid (NPR)')).toHaveFocus();

    await page.getByLabelText('Amount paid (NPR)').fill('1200');
    await page.getByRole('dialog').getByText('Transport and taxi', { exact: true }).click();
    await page.getByLabelText('Who was paid').fill('Sagar Taxi');

    // What it was for is needed: nothing is sent without it
    await page.getByRole('button', { name: 'Record expense' }).last().click();

    await expect.element(page.getByText('Say what it was for, in under 120 characters.')).toBeVisible();
    // Said by the button, and the cursor taken to the field
    await expect.element(page.getByRole('dialog').getByRole('alert')).toHaveTextContent('Some fields need attention.');
    await expect.element(page.getByLabelText(/^What for/)).toHaveFocus();
    expect(record).not.toHaveBeenCalled();

    await page.getByLabelText(/^What for/).fill('Taxi to the bank');
    await page.getByRole('button', { name: 'Record expense' }).last().click();

    await vi.waitFor(() => expect(record).toHaveBeenCalledOnce());

    expect(record.mock.calls[0]![0]).toMatchObject({
      propertySlug: 'pokhara',
      input: { description: 'Taxi to the bank', categoryId: ID(1), total: '1200', vat: '0', method: 'cash', vendorId: null, payee: 'Sagar Taxi', payeeTaxId: null, receiptKey: null },
    });

    await expect.element(page.getByText('Recorded NPR 1,200.00.')).toBeVisible();
  });

  it('puts an expense against an event (Unit 15.6)', async () => {
    const record = ok({ totalMinor: '150000', needsApproval: false });
    await render(wrap(<Expenses {...props({ record, view: view({ events: [{ id: ID(40), eventNo: 12, name: 'Sharma wedding', firstDay: '2026-12-09' }] }) })} />));

    await page.getByRole('button', { name: 'Record expense' }).click();
    await page.getByLabelText('Amount paid (NPR)').fill('1500');
    await page.getByLabelText(/^What for/).fill('Flowers for the stage');
    await page.getByRole('dialog').getByText('Transport and taxi', { exact: true }).click();
    await page.getByLabelText('Who was paid').fill('Phool Bazar');
    await page.getByRole('combobox', { name: 'For an event' }).selectOptions(ID(40));
    await page.getByRole('button', { name: 'Record expense' }).last().click();

    await vi.waitFor(() => expect(record).toHaveBeenCalledOnce());

    expect(record.mock.calls[0]![0].input).toMatchObject({ total: '1500', eventId: ID(40) });
  });

  it('says an amount above the limit waits for a manager, and works out the VAT in a total', async () => {
    const record = ok({ totalMinor: '904000', needsApproval: true });
    await render(wrap(<Expenses {...props({ record })} />));

    await page.getByRole('button', { name: 'Record expense' }).click();
    await page.getByLabelText('Amount paid (NPR)').fill('9040');
    await page.getByLabelText(/^What for/).fill('Soap and shampoo');
    await page.getByRole('dialog').getByText('Guest and cleaning supplies', { exact: true }).click();

    await expect.element(page.getByText('Above NPR 5,000.00: this waits for a manager\'s approval.')).toBeVisible();

    await page.getByLabelText('The bill shows VAT').click();

    await expect.element(page.getByLabelText('VAT', { exact: true })).toHaveValue('1040.00');

    await page.getByLabelText('PAN').fill('600000003');
    await page.getByRole('button', { name: 'Send for approval' }).click();

    await vi.waitFor(() => expect(record).toHaveBeenCalledOnce());

    expect(record.mock.calls[0]![0].input).toMatchObject({ total: '9040', vat: '1040.00', payeeTaxId: '600000003' });

    await expect.element(page.getByText('NPR 9,040.00 sent for a manager\'s approval.')).toBeVisible();
  });

  it('lets a manager approve at once, and reject only with a reason', async () => {
    const decide = ok({ approved: true });
    await render(wrap(<Expenses {...props({ canApprove: true, decide })} />));

    await page.getByRole('button', { name: 'Approve NPR 7,000.00: Plumber' }).click();

    await vi.waitFor(() => expect(decide).toHaveBeenCalledOnce());

    expect(decide.mock.calls[0]![0].input).toEqual({ expenseId: ID(22), approved: true, reason: '' });

    await page.getByRole('button', { name: 'Reject NPR 7,000.00: Plumber' }).click();
    await page.getByRole('button', { name: 'Reject', exact: true }).click();

    await expect.element(page.getByText('Give a reason (3 to 300 characters).')).toBeVisible();
    expect(decide).toHaveBeenCalledOnce();

    await page.getByLabelText('Reason').fill('Not our plumber');
    await page.getByRole('button', { name: 'Reject', exact: true }).click();

    await vi.waitFor(() => expect(decide).toHaveBeenCalledTimes(2));

    expect(decide.mock.calls[1]![0].input).toEqual({ expenseId: ID(22), approved: false, reason: 'Not our plumber' });
  });

  it('offers a reversal only on the recorder\'s own expense of the day, with a reason', async () => {
    const reverse = ok();
    await render(wrap(<Expenses {...props({ reverse })} />));

    await page.getByRole('button', { name: /Bhatbhateni/ }).click();

    await expect.element(page.getByRole('button', { name: 'Reverse expense' })).not.toBeInTheDocument();

    await userEvent.keyboard('{Escape}');
    await page.getByRole('button', { name: /Taxi to the bank/ }).click();
    await page.getByLabelText('Reason').fill('Typed twice');
    await page.getByRole('button', { name: 'Reverse expense' }).click();

    await vi.waitFor(() => expect(reverse).toHaveBeenCalledOnce());

    expect(reverse.mock.calls[0]![0].input).toEqual({ expenseId: ID(20), reason: 'Typed twice' });
  });

  it('filters the day by category, method and recorder, and totals what is shown', async () => {
    await render(wrap(<Expenses {...props()} />));

    await page.getByLabelText('Paid by').selectOptions('bank');

    await expect.element(page.getByRole('button', { name: /Taxi to the bank/ })).not.toBeInTheDocument();
    await expect.element(page.getByText('Total shown')).toBeVisible();

    await page.getByLabelText('Recorded by').selectOptions('user_fd');

    await expect.element(page.getByText('No expenses match these filters.')).toBeVisible();
  });

  it('teaches the first step on an empty day, and reads in Nepali', async () => {
    await render(wrap(<Expenses {...props({ view: view({ day: [], waiting: [] }) })} />, 'ne'));

    await expect.element(page.getByText('आज कुनै खर्च छैन')).toBeVisible();

    await page.getByRole('button', { name: 'खर्च लेख्नुहोस्' }).first().click();

    await expect.element(page.getByRole('radio', { name: 'यातायात र ट्याक्सी' })).toBeVisible();
  });
});

describe('expense settings (Unit 15.2)', () => {
  const settings: ExpenseSettingsView = {
    categories: [
      { id: ID(1), name: 'Transport and taxi', nameNe: 'यातायात र ट्याक्सी', accountId: ID(50), account: 'Other expenses', code: '5990', isActive: true },
      { id: ID(3), name: 'Laundry', nameNe: null, accountId: ID(51), account: 'Guest supplies', code: '5500', isActive: false },
    ],
    accounts: [{ id: ID(50), code: '5990', name: 'Other expenses' }, { id: ID(51), code: '5500', name: 'Guest supplies' }],
    limitMinor: '500000',
  };

  it('lists categories with their accounts, and changes the approval limit', async () => {
    const saveLimit = ok({ propertyId: ID(99) });
    await render(wrap(<ExpenseSettings view={settings} currency="NPR" property={property} saveCategory={ok({ id: ID(4) })} saveLimit={saveLimit} />));

    await expect.element(page.getByRole('rowheader', { name: /Laundry/ })).toHaveTextContent('Inactive');
    await expect.element(page.getByText('NPR 5,000.00')).toBeVisible();

    await page.getByRole('button', { name: 'Change limit' }).click();
    await page.getByLabelText('Limit (NPR)').fill('3000');
    await page.getByRole('button', { name: 'Save' }).click();

    await vi.waitFor(() => expect(saveLimit).toHaveBeenCalledOnce());

    expect(saveLimit.mock.calls[0]![0].input).toEqual({ approvalLimit: '3000' });
  });

  it('creates a category with its Nepali name and account', async () => {
    const saveCategory = ok({ id: ID(4) });
    await render(wrap(<ExpenseSettings view={settings} currency="NPR" property={property} saveCategory={saveCategory} saveLimit={null} />));

    await expect.element(page.getByRole('button', { name: 'Change limit' })).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'New category' }).click();
    await page.getByLabelText(/^Name/).fill('Newspapers');
    await page.getByLabelText('Nepali name').fill('पत्रिका');
    await page.getByLabelText('Expense account').selectOptions(ID(51));
    await page.getByRole('button', { name: 'Create category' }).click();

    await vi.waitFor(() => expect(saveCategory).toHaveBeenCalledOnce());

    expect(saveCategory.mock.calls[0]![0].input).toEqual({ id: null, name: 'Newspapers', nameNe: 'पत्रिका', accountId: ID(51), isActive: true });
  });
});

describe('a bill line by category (Unit 15.2)', () => {
  it('sets the line\'s account from the category and sends both', async () => {
    const options: BillFormOptions = {
      accounts: [{ id: ID(50), code: '5400', name: 'Food cost', type: 'expense' }, { id: ID(51), code: '5500', name: 'Guest supplies', type: 'expense' }],
      vatBps: 1300,
      tdsTypes: [],
      categories: [{ id: ID(2), name: 'Guest and cleaning supplies', nameNe: null, accountId: ID(51) }],
      stockItems: [],
      stores: [],
      inventoryAccountId: null,
      events: [],
    };
    const seller: VendorRow = { id: ID(30), name: 'Sabji Mandi', taxId: '600000004', vatRegistered: true, contactName: null, phone: null, email: null, address: null, paymentTermsDays: 15, defaultAccountId: ID(50), isActive: true, balanceMinor: '0', overdueMinor: '0' };
    const record = ok({ totalMinor: '113000' });
    await render(wrap(
      <Sheet open>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-lg
        "
        >
          <BillForm vendors={[seller]} vendorId={ID(30)} options={options} businessDate={TODAY} currency="NPR" property={property} record={record} submissionKey="k" onDone={() => {}} />
        </SheetContent>
      </Sheet>,
    ));

    await page.getByLabelText('Bill number').fill('SM-9');
    await page.getByLabelText('Description').fill('Soap');
    await page.getByLabelText('Account').click();
    await userEvent.keyboard('guest');
    await page.getByRole('option', { name: /^Guest and cleaning/ }).click();
    await page.getByLabelText('Price').fill('1000');
    await page.getByRole('button', { name: 'Record bill' }).click();

    await vi.waitFor(() => expect(record).toHaveBeenCalledOnce());

    expect(record.mock.calls[0]![0].input.lines[0]).toMatchObject({ accountId: ID(51), expenseCategoryId: ID(2), vat: '130.00' });
  });
});
