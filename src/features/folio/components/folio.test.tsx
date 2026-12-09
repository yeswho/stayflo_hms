import type { FolioWindow, PostableCharge, PostingView } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { FolioPanel } from './FolioPanel';
import { HouseAccounts } from './HouseAccounts';
import '@/styles/global.css';

const router = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => router,
  Link: (props: { href: string; className?: string; children: React.ReactNode }) => <a href={props.href} className={props.className}>{props.children}</a>,
}));

const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const ID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const property = { propertySlug: 'pokhara', propertyId: ID(99) };
const ok = (data: object = {}) => vi.fn().mockResolvedValue({ ok: true, data });
const line = (n: number, extra: Partial<PostingView>): PostingView => ({
  id: ID(n),
  businessDate: '2026-12-07',
  kind: 'charge',
  description: 'Food',
  quantity: 1,
  unitAmountMinor: '100000',
  amountMinor: '100000',
  taxInclusive: false,
  chargeCode: 'FOOD',
  parentPostingId: null,
  reversesPostingId: null,
  reversedBy: null,
  reason: null,
  source: 'manual',
  createdAt: '2026-12-07T10:00:00Z',
  ...extra,
});
const windows: FolioWindow[] = [
  {
    id: ID(1),
    windowNo: 1,
    payeeType: 'guest',
    payeeName: 'Asha Gurung',
    payeePan: null,
    status: 'open',
    balanceMinor: '124300',
    postings: [
      line(10, {}),
      line(11, { kind: 'tax', description: 'Service charge', amountMinor: '10000', unitAmountMinor: '10000', parentPostingId: ID(10), chargeCode: 'FOOD' }),
      line(12, { kind: 'tax', description: 'VAT', amountMinor: '14300', unitAmountMinor: '14300', parentPostingId: ID(10), chargeCode: 'FOOD' }),
      line(13, { description: 'Laundry', chargeCode: 'LAUNDRY', unitAmountMinor: '50000', amountMinor: '50000', reversedBy: ID(14) }),
      line(14, { description: 'Laundry', chargeCode: 'LAUNDRY', quantity: -1, unitAmountMinor: '50000', amountMinor: '-50000', reversesPostingId: ID(13), reason: 'Complimentary', businessDate: '2026-12-08' }),
    ],
  },
  { id: ID(2), windowNo: 2, payeeType: 'company', payeeName: 'Everest Treks', payeePan: '123456789', status: 'open', balanceMinor: '0', postings: [] },
];
const charges: PostableCharge[] = [
  { id: ID(30), code: 'FOOD', name: 'Food', category: 'fnb', taxes: ['SC', 'VAT'] },
  { id: ID(31), code: 'TIP', name: 'Gratuity', category: 'misc', taxes: [] },
];
const actions = () => ({ post: ok({ id: ID(40), totalMinor: '124300' }), reverse: ok({ id: ID(41), totalMinor: '-124300' }), addWindow: ok({ id: ID(2), windowNo: 3 }) });
const panel = (extra: { can?: { post: boolean; reverse: boolean }; actions?: ReturnType<typeof actions> } = {}) => wrap(
  <FolioPanel windows={windows} charges={charges} currency="NPR" property={property} reservationId={ID(50)} can={extra.can ?? { post: true, reverse: true }} actions={extra.actions ?? actions()} />,
);

describe('FolioPanel', () => {
  it('lists a window\'s lines with taxes under their charge, reversals with reasons, and the balance', async () => {
    await render(panel());

    const table = page.getByRole('table', { name: 'Lines on window 1' });

    await expect.element(table.getByRole('row', { name: /Food\s*FOOD.*1,000\.00/ })).toBeVisible();
    await expect.element(table.getByRole('row', { name: /Service charge.*100\.00/ })).toBeVisible();
    await expect.element(table.getByText('Reversal: Laundry')).toBeVisible();
    await expect.element(table.getByText('Reason: Complimentary')).toBeVisible();
    await expect.element(table.getByRole('row', { name: /^Balance.*1,243\.00/ })).toBeVisible();
    // Only the live charge can be reversed: not tax lines, a reversed charge or a reversal
    await expect.element(table.getByRole('button', { name: /^Reverse/ })).toHaveAccessibleName('Reverse Food');

    // The second window, by keyboard
    await page.getByRole('tab', { name: /Window 1 Asha Gurung/ }).click();
    await userEvent.keyboard('{ArrowRight}');

    await expect.element(page.getByRole('tab', { name: /Window 2 Everest Treks/ })).toHaveAttribute('aria-selected', 'true');
    await expect.element(page.getByRole('tab', { name: /Window 2 Everest Treks/ })).toHaveFocus();

    await expect.element(page.getByText('No charges yet. Room nights post at night audit.')).toBeVisible();
    await expect.element(page.getByText('PAN 123456789')).toBeVisible();
  });

  it('posts a charge to the selected window, inclusive of tax when ticked', async () => {
    const a = actions();
    await render(panel({ actions: a }));

    await page.getByRole('button', { name: 'Post charge' }).click();
    const sheet = page.getByRole('dialog');

    await expect.element(sheet.getByText('To window 1, billed to Asha Gurung. Taxes are added as their own lines.')).toBeVisible();
    await expect.element(sheet.getByText('Adds SC, VAT.')).toBeVisible();

    await sheet.getByLabelText('Unit price (NPR)').fill('0');
    await sheet.getByRole('button', { name: 'Post charge' }).click();

    await expect.element(sheet.getByText('Enter a price above 0, like 1250 or 1250.50.')).toBeVisible();
    expect(a.post).not.toHaveBeenCalled();

    await sheet.getByLabelText('Quantity').fill('2');
    await sheet.getByLabelText('Unit price (NPR)').fill('621.50');
    await sheet.getByLabelText('The price includes taxes').click();
    await sheet.getByRole('button', { name: 'Post charge' }).click();

    await expect.element(page.getByText('Posted NPR 1,243.00.')).toBeInTheDocument();
    expect(a.post).toHaveBeenCalledWith(expect.objectContaining({ input: { folioId: ID(1), chargeCodeId: ID(30), quantity: 2, unitPrice: '621.50', taxInclusive: true, description: null } }));
    expect(router.refresh).toHaveBeenCalled();
  });

  it('reverses a charge with a reason, and hides what the user may not do', async () => {
    const a = actions();
    await render(panel({ actions: a }));

    await page.getByRole('button', { name: 'Reverse Food' }).click();
    const sheet = page.getByRole('dialog');

    await expect.element(sheet.getByText('NPR 1,243.00')).toBeVisible();

    await sheet.getByRole('button', { name: 'Reverse charge' }).click();

    await expect.element(sheet.getByText('Give a reason of at least 3 characters.')).toBeVisible();

    await sheet.getByLabelText('Reason').fill('Posted to the wrong room');
    await sheet.getByRole('button', { name: 'Reverse charge' }).click();

    await expect.element(page.getByText('Food reversed.')).toBeInTheDocument();
    expect(a.reverse).toHaveBeenCalledWith(expect.objectContaining({ input: { postingId: ID(10), reason: 'Posted to the wrong room' } }));
  });

  it('shows no posting or reversing to a read-only user', async () => {
    await render(panel({ can: { post: false, reverse: false } }));

    await expect.element(page.getByRole('table', { name: 'Lines on window 1' })).toBeVisible();
    expect(page.getByRole('button', { name: 'Post charge' }).elements()).toHaveLength(0);
    expect(page.getByRole('button', { name: /^Reverse/ }).elements()).toHaveLength(0);
    expect(page.getByRole('button', { name: 'Add window' }).elements()).toHaveLength(0);
  });

  it('adds a window for a company with a PAN', async () => {
    const a = actions();
    await render(panel({ actions: a }));

    await page.getByRole('button', { name: 'Add window' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByLabelText('Name').fill('Himalayan Adventures');
    await sheet.getByLabelText('PAN (optional)').fill('12');
    await sheet.getByRole('button', { name: 'Add window' }).click();

    await expect.element(sheet.getByText('A PAN is 9 digits.')).toBeVisible();

    await sheet.getByLabelText('PAN (optional)').fill('987654321');
    await sheet.getByRole('button', { name: 'Add window' }).click();

    await expect.element(page.getByText('Window 3 added.')).toBeInTheDocument();
    expect(a.addWindow).toHaveBeenCalledWith(expect.objectContaining({ input: { reservationId: ID(50), payeeType: 'company', payeeName: 'Himalayan Adventures', payeePan: '987654321' } }));
  });
});

describe('HouseAccounts', () => {
  it('lists house accounts and opens a new one', async () => {
    const create = ok({ id: ID(60) });
    await render(wrap(
      <HouseAccounts
        accounts={[{ id: ID(61), payeeName: 'Walk-in lunch', payeePan: null, status: 'open', balanceMinor: '24860', createdAt: '2026-12-07T10:00:00Z' }]}
        currency="NPR"
        property={property}
        can={{ create: true }}
        create={create}
      />,
    ));

    await expect.element(page.getByRole('row', { name: /Walk-in lunch — Open NPR 248.60/ })).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Walk-in lunch' })).toHaveAttribute('href', `/dashboard/pokhara/house-accounts/${ID(61)}`);

    await page.getByRole('button', { name: 'New house account' }).click();
    await page.getByRole('dialog').getByLabelText('Billed to').fill('Spa visitor');
    await page.getByRole('dialog').getByRole('button', { name: 'Open account' }).click();
    await vi.waitFor(() => expect(router.push).toHaveBeenCalledWith(`/dashboard/pokhara/house-accounts/${ID(60)}`));

    expect(create).toHaveBeenCalledWith(expect.objectContaining({ input: { payeeName: 'Spa visitor', payeePan: null } }));
  });
});
