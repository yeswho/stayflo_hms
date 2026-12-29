import type { BillingOptions, CompanyAccountRow, CompanyAccountDetail as Detail } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { CompanyAccountDetail } from './CompanyAccountDetail';
import { CompanyAccounts } from './CompanyAccounts';
import { WindowBilling } from './WindowBilling';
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
const aging = { days_0_30: '452000', days_31_60: '226000', days_61_90: '0', days_90_plus: '13000', total: '691000' };
const everest: CompanyAccountRow = { id: ID(1), kind: 'company', name: 'Everest Treks', taxId: '600000001', email: 'accounts@everest.example', address: null, contactName: 'Pemba', creditLimitMinor: '10000000', paymentTermsDays: 30, isActive: true, commissionBps: 0, balanceMinor: '691000', overdueMinor: '239000' };
const booking: CompanyAccountRow = { ...everest, id: ID(2), kind: 'ota', name: 'Booking.com', taxId: null, email: null, creditLimitMinor: null, balanceMinor: '0', overdueMinor: '0' };

describe('company accounts list (Unit 11.3)', () => {
  it('shows what each account owes, flags overdue amounts and OTAs, and opens a new account in a sheet', async () => {
    const save = ok({ id: ID(3) });
    await render(wrap(<CompanyAccounts accounts={[everest, booking]} aging={aging} currency="NPR" property={property} save={save} />));

    await expect.element(page.getByRole('link', { name: 'Everest Treks' })).toHaveAttribute('href', `/dashboard/pokhara/city-ledger/${ID(1)}`);
    await expect.element(page.getByText('OTA', { exact: true })).toBeVisible();
    await expect.element(page.getByText('No limit')).toBeInTheDocument();
    await expect.element(page.getByRole('term').filter({ hasText: 'Owed' })).toBeVisible();

    await page.getByRole('button', { name: 'New account' }).click();
    await page.getByLabelText('Name').fill('Annapurna Tours');
    await page.getByLabelText('Credit limit (NPR)').fill('50000');
    await page.getByRole('button', { name: 'Create account' }).click();

    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());

    expect(save.mock.calls[0]![0]).toMatchObject({ propertySlug: 'pokhara', input: { id: null, name: 'Annapurna Tours', creditLimit: '50000', paymentTermsDays: 30, taxId: null, email: null } });

    await vi.waitFor(() => expect(router.push).toHaveBeenCalledWith(`/dashboard/pokhara/city-ledger/${ID(3)}`));
  });

  it('opens a travel agency with its commission on room revenue (Unit 12.2)', async () => {
    const save = ok({ id: ID(3) });
    await render(wrap(<CompanyAccounts accounts={[everest]} aging={aging} currency="NPR" property={property} save={save} />));

    await page.getByRole('button', { name: 'New account' }).click();

    // A company earns no commission: the field shows only for an agency
    expect(page.getByLabelText(/^Commission/).elements()).toHaveLength(0);

    await page.getByLabelText('Name').fill('Trek Nepal');
    await page.getByRole('radio', { name: /Travel agency/ }).click();
    await page.getByLabelText(/^Commission/).fill('12.5');
    await page.getByRole('button', { name: 'Create account' }).click();

    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());

    expect(save.mock.calls[0]![0]).toMatchObject({ input: { name: 'Trek Nepal', kind: 'agency', commission: '12.5' } });
  });

  it('teaches the first step when there are no accounts, and offers nothing to change without permission', async () => {
    await render(wrap(<CompanyAccounts accounts={[]} aging={{ ...aging, total: '0' }} currency="NPR" property={property} save={null} />));

    await expect.element(page.getByText('No company accounts yet')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'New account' })).not.toBeInTheDocument();
  });

  it('explains a taken name from the server', async () => {
    const save = vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { name: ['taken'] } } });
    await render(wrap(<CompanyAccounts accounts={[everest]} aging={aging} currency="NPR" property={property} save={save} />));

    await page.getByRole('button', { name: 'New account' }).click();
    await page.getByLabelText('Name').fill('everest treks');
    await page.getByRole('button', { name: 'Create account' }).click();

    await expect.element(page.getByText('Another account already has this name.')).toBeVisible();
  });
});

const detail: Detail = {
  account: everest,
  aging,
  items: [
    { id: ID(10), businessDate: '2026-09-21', dueDate: '2026-10-21', description: 'Asha Gurung · 2083/84-000001', amountMinor: '113000', openMinor: '13000', creditMinor: '0', ageDays: 100, overdue: true, folio: { id: ID(20), reservationId: ID(30), confirmationNo: 'POK-100001' } },
    { id: ID(11), businessDate: '2026-12-25', dueDate: '2027-01-24', description: '2083/84-000004', amountMinor: '452000', openMinor: '452000', creditMinor: '0', ageDays: 5, overdue: false, folio: { id: ID(21), reservationId: null, confirmationNo: null } },
  ],
  payments: [{ id: ID(40), businessDate: '2026-12-27', method: 'bank', reference: 'NIC-1', amountMinor: '100000', items: 1 }],
  writeOffs: [],
  expenseAccounts: [{ id: ID(50), code: '5100', name: 'Other expenses' }, { id: ID(51), code: '5200', name: 'Bad debts' }],
};
const detailActions = () => ({ save: ok({ id: ID(1) }), pay: ok({ amountMinor: '691000' }), writeOff: ok({ amountMinor: '13000' }), sendStatement: ok({ to: 'accounts@everest.example' }) });

describe('company account detail (Unit 11.3)', () => {
  it('lists open items oldest first with where they came from, and records a payment of what is owed', async () => {
    const actions = detailActions();
    await render(wrap(<CompanyAccountDetail detail={detail} currency="NPR" property={property} actions={actions} />));

    await expect.element(page.getByRole('link', { name: 'POK-100001' })).toHaveAttribute('href', `/dashboard/pokhara/reservations/${ID(30)}`);
    await expect.element(page.getByRole('link', { name: 'House account' })).toHaveAttribute('href', `/dashboard/pokhara/house-accounts/${ID(21)}`);
    await expect.element(page.getByText('NIC-1')).toBeVisible();

    await page.getByRole('button', { name: 'Record payment' }).click();

    await expect.element(page.getByLabelText(/^Amount/)).toHaveValue('6910.00');

    await page.getByLabelText(/^Reference/).fill('NIC-2');
    await page.getByRole('dialog').getByRole('button', { name: 'Record payment' }).click();

    await vi.waitFor(() => expect(actions.pay).toHaveBeenCalledOnce());

    expect(actions.pay.mock.calls[0]![0].input).toEqual({ companyAccountId: ID(1), method: 'bank', amount: '6910.00', reference: 'NIC-2', allocations: null });
    await expect.element(page.getByRole('status')).toHaveTextContent('Payment of');
  });

  it('asks for a bank reference before sending, and explains a payment over the balance', async () => {
    const actions = { ...detailActions(), pay: vi.fn().mockResolvedValue({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'x', fieldErrors: { amount: ['over_balance', '6910.00'] } } }) };
    await render(wrap(<CompanyAccountDetail detail={detail} currency="NPR" property={property} actions={actions} />));

    await page.getByRole('button', { name: 'Record payment' }).click();
    await page.getByLabelText(/^Amount/).fill('9000');
    await page.getByRole('dialog').getByRole('button', { name: 'Record payment' }).click();

    await expect.element(page.getByText('Enter the bank transfer reference.')).toBeVisible();

    expect(actions.pay).not.toHaveBeenCalled();

    await page.getByLabelText(/^Reference/).fill('NIC-2');
    await page.getByRole('dialog').getByRole('button', { name: 'Record payment' }).click();

    await expect.element(page.getByText(/more than the account owes/)).toBeVisible();
  });

  it('writes off an item to Bad debts by default, with a reason', async () => {
    const actions = detailActions();
    await render(wrap(<CompanyAccountDetail detail={detail} currency="NPR" property={property} actions={actions} />));

    await page.getByRole('button', { name: 'Write off Asha Gurung · 2083/84-000001' }).click();

    await expect.element(page.getByLabelText(/^Expense account/)).toHaveValue(ID(51));

    await page.getByLabelText(/^Reason/).fill('Company closed');
    await page.getByRole('dialog').getByRole('button', { name: 'Write off' }).click();

    await vi.waitFor(() => expect(actions.writeOff).toHaveBeenCalledOnce());

    expect(actions.writeOff.mock.calls[0]![0].input).toEqual({ itemId: ID(10), accountId: ID(51), amount: '130.00', reason: 'Company closed' });
  });

  it('emails a statement, and shows only what the role may do', async () => {
    const actions = detailActions();
    const { rerender } = await render(wrap(<CompanyAccountDetail detail={detail} currency="NPR" property={property} actions={actions} />));

    await page.getByRole('button', { name: 'Email statement' }).click();

    await expect.element(page.getByRole('status')).toHaveTextContent('Statement on its way to accounts@everest.example.');
    await expect.element(page.getByRole('link', { name: 'Print statement' })).toHaveAttribute('href', `/dashboard/pokhara/city-ledger/${ID(1)}/statement`);

    await rerender(wrap(<CompanyAccountDetail detail={detail} currency="NPR" property={property} actions={{ save: null, pay: null, writeOff: null, sendStatement: null }} />));

    await expect.element(page.getByRole('button', { name: 'Record payment' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'Email statement' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: /^Write off/ })).not.toBeInTheDocument();
    await expect.element(page.getByRole('link', { name: 'Print statement' })).toBeVisible();
  });
});

const options: BillingOptions = {
  windows: [{ folioId: ID(60), windowNo: 1, payeeName: 'Asha Gurung', balanceMinor: '1243000', companyAccountId: null, companyName: null }],
  accounts: [{ id: ID(1), name: 'Everest Treks', kind: 'company' }, { id: ID(2), name: 'Booking.com', kind: 'ota' }],
};

describe('window billing (Unit 11.3)', () => {
  it('bills a window to an account, or moves its balance now', async () => {
    const actions = { link: ok(), transfer: ok() };
    await render(wrap(<WindowBilling options={options} currency="NPR" property={property} actions={actions} />));

    await expect.element(page.getByText('Not billed to an account')).toBeVisible();

    await page.getByRole('button', { name: 'Bill to an account' }).click();
    await page.getByRole('button', { name: 'Bill window to account' }).click();

    await vi.waitFor(() => expect(actions.link).toHaveBeenCalledOnce());

    expect(actions.link.mock.calls[0]![0].input).toEqual({ folioId: ID(60), companyAccountId: ID(1) });
    await expect.element(page.getByRole('status')).toHaveTextContent('The window is billed to Everest Treks.');
  });

  it('explains a transfer over the credit limit with what is still available', async () => {
    const actions = { link: ok(), transfer: vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { companyAccountId: ['over_credit_limit', '8700.00'] } } }) };
    await render(wrap(<WindowBilling options={options} currency="NPR" property={property} actions={actions} />));

    await page.getByRole('button', { name: 'Bill to an account' }).click();
    await page.getByRole('button', { name: /^Move .* now$/ }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent(/credit limit\. Available: .*8,700\.00/);
  });

  it('shows the billed account read-only without permission, and nothing when no window is billed', async () => {
    const billed = { ...options, windows: [{ ...options.windows[0]!, companyAccountId: ID(1), companyName: 'Everest Treks' }] };
    const { rerender } = await render(wrap(<WindowBilling options={billed} currency="NPR" property={property} actions={null} />));

    await expect.element(page.getByRole('link', { name: 'Everest Treks' })).toHaveAttribute('href', `/dashboard/pokhara/city-ledger/${ID(1)}`);
    await expect.element(page.getByRole('button', { name: 'Change' })).not.toBeInTheDocument();

    await rerender(wrap(<WindowBilling options={options} currency="NPR" property={property} actions={null} />));

    await expect.element(page.getByRole('heading', { name: 'City ledger billing' })).not.toBeInTheDocument();
  });
});
