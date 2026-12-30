import type { FolioWindow, PostableCharge, PostingView, RoutingRuleView } from '../queries';
import type { IntentView } from '@/features/payments';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
  movesPostingId: null,
  movedBy: null,
  counterpart: null,
  payment: null,
  items: null,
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
const actions = () => ({
  post: ok({ id: ID(40), totalMinor: '124300', windowNo: 1, routed: false }),
  reverse: ok({ id: ID(41), totalMinor: '-124300' }),
  addWindow: ok({ id: ID(2), windowNo: 3 }),
  transfer: ok({ transferId: ID(42), moved: 1, totalMinor: '124300' }),
  addRule: ok({ id: ID(43) }),
  removeRule: ok({ id: ID(44) }),
  pay: ok({ id: ID(45), amountMinor: '1332500' }),
  refund: ok({ id: ID(46), amountMinor: '40000' }),
  createIntent: ok({ id: ID(47), provider: 'khalti', qrPayload: null, paymentUrl: 'https://test-pay.khalti.com/?pidx=abc', expiresAt: '2026-12-07T12:00:00Z', amountMinor: '124300' }),
  checkIntent: ok({ status: 'pending' }),
  gatewayRefund: ok({ id: ID(48), amountMinor: '50000' }),
});
const panel = (extra: { can?: Partial<{ post: boolean; reverse: boolean; transfer: boolean; routing: boolean; collect: boolean; refund: boolean }>; actions?: ReturnType<typeof actions>; rules?: RoutingRuleView[] } = {}) => wrap(
  <FolioPanel gateways={[]} intents={[]} windows={windows} charges={charges} currency="NPR" property={property} reservationId={ID(50)} confirmationNo="POK-100001" rules={extra.rules ?? []} can={{ post: true, reverse: true, transfer: true, routing: true, collect: true, refund: true, ...extra.can }} actions={extra.actions ?? actions()} />,
);

// The reverse column shows from the sm breakpoint; these are desktop tests (front desk is ≥ 1024 px)
beforeEach(async () => {
  await page.viewport(1280, 900);
});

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
    await render(panel({ can: { post: false, reverse: false, transfer: false, routing: false } }));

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

describe('FolioPanel transfers and routing (Unit 4.3)', () => {
  it('moves ticked charges to another window, or to another reservation', async () => {
    const a = actions();
    await render(panel({ actions: a }));

    // Only live charges can be ticked: not taxes, a reversed charge or a reversal
    const table = page.getByRole('table', { name: 'Lines on window 1' });

    expect(table.getByRole('checkbox').elements()).toHaveLength(1);

    await table.getByRole('checkbox', { name: 'Select Food' }).click();

    await expect.element(page.getByText('1 charge selected')).toBeVisible();

    await page.getByRole('button', { name: 'Move…' }).click();
    const sheet = page.getByRole('dialog');

    await expect.element(sheet.getByText('NPR 1,243.00')).toBeVisible();
    await expect.element(sheet.getByRole('radio', { name: /Window 2 Everest Treks/ })).toBeChecked();

    // Another reservation by confirmation number
    await sheet.getByRole('radio', { name: 'Another reservation at this hotel' }).click();
    await sheet.getByLabelText('Confirmation number').fill('pok-100002');
    await sheet.getByLabelText('Window', { exact: true }).selectOptions('2');
    await sheet.getByRole('button', { name: 'Move 1 charge' }).click();

    await expect.element(page.getByText('1 charge moved.')).toBeInTheDocument();
    expect(a.transfer).toHaveBeenCalledWith(expect.objectContaining({ input: { postingIds: [ID(10)], to: { confirmationNo: 'POK-100002', windowNo: 2 } } }));
  });

  it('names where a moved charge went and came from, and offers no reversal on it', async () => {
    const moved: FolioWindow = {
      ...windows[0]!,
      postings: [
        line(10, { movedBy: ID(15) }),
        line(15, { description: 'Food', amountMinor: '-100000', quantity: -1, movesPostingId: ID(10), source: 'transfer', counterpart: { windowNo: 2, payeeName: 'Everest Treks', confirmationNo: 'POK-100001' } }),
        line(16, { description: 'Minibar', source: 'transfer', counterpart: { windowNo: 1, payeeName: 'Ram Thapa', confirmationNo: 'POK-100009' } }),
      ],
    };
    await render(wrap(<FolioPanel gateways={[]} intents={[]} windows={[moved]} charges={charges} currency="NPR" property={property} reservationId={ID(50)} confirmationNo="POK-100001" rules={[]} can={{ post: true, reverse: true, transfer: true, routing: true, collect: true, refund: true }} actions={actions()} />));

    await expect.element(page.getByText('Food, moved to window 2 · Everest Treks')).toBeVisible();
    await expect.element(page.getByText('Moved from POK-100009 window 1')).toBeVisible();
    await expect.element(page.getByText('Moved', { exact: true })).toBeVisible();
    // Only the charge moved in can be reversed or moved on
    await expect.element(page.getByRole('button', { name: /^Reverse/ })).toHaveAccessibleName('Reverse Minibar');
    await expect.element(page.getByRole('checkbox')).toHaveAccessibleName('Select Minibar');
  });

  it('lists the items behind a room-service charge, delivered here or moved in', async () => {
    const kot: FolioWindow = {
      ...windows[0]!,
      postings: [
        line(10, { description: 'KOT 1 · Food', source: 'restaurant', amountMinor: '90000', unitAmountMinor: '90000', items: [{ id: ID(60), kotNo: 1, businessDate: '2026-12-07', name: 'Chicken momo', quantity: 2, unitPriceMinor: '45000', amountMinor: '90000' }] }),
        line(16, { description: 'KOT 2 · Beverage', source: 'transfer', chargeCode: 'BEV', amountMinor: '12000', unitAmountMinor: '12000', counterpart: { windowNo: 2, payeeName: 'Everest Treks', confirmationNo: null }, items: [{ id: ID(61), kotNo: 2, businessDate: '2026-12-07', name: 'Masala tea', quantity: 1, unitPriceMinor: '12000', amountMinor: '12000' }] }),
      ],
    };
    await render(wrap(<FolioPanel gateways={[]} intents={[]} windows={[kot]} charges={charges} currency="NPR" property={property} reservationId={ID(50)} confirmationNo="POK-100001" rules={[]} can={{ post: true, reverse: true, transfer: true, routing: true, collect: true, refund: true }} actions={actions()} />));

    const food = page.getByRole('list', { name: 'Items on KOT 1 · Food' });

    await expect.element(food.getByRole('listitem')).toHaveTextContent(/2 × Chicken momo.*900\.00/);
    await expect.element(page.getByRole('list', { name: 'Items on KOT 2 · Beverage' }).getByRole('listitem')).toHaveTextContent(/1 × Masala tea.*120\.00/);
  });

  it('lists routing rules most specific first, and adds and removes them', async () => {
    const a = actions();
    const rules: RoutingRuleView[] = [
      { id: ID(70), match: { kind: 'code', code: 'MINIBAR', name: 'Minibar' }, targetFolioId: ID(2), targetWindowNo: 2, targetPayee: 'Everest Treks', validFrom: null, validTo: null },
      { id: ID(71), match: { kind: 'category', category: 'room' }, targetFolioId: ID(2), targetWindowNo: 2, targetPayee: 'Everest Treks', validFrom: '2026-12-07', validTo: '2026-12-09' },
    ];
    await render(panel({ actions: a, rules }));

    const list = page.getByRole('region', { name: 'Routing' });

    await expect.element(list.getByText('MINIBAR · Minibar')).toBeVisible();
    await expect.element(list.getByText('7 Dec 2026 to 9 Dec 2026')).toBeVisible();

    await list.getByRole('button', { name: 'Remove the rule for Room' }).click();

    await expect.element(page.getByText('Rule removed: Room.')).toBeInTheDocument();
    expect(a.removeRule).toHaveBeenCalledWith(expect.objectContaining({ input: { id: ID(71) } }));

    await page.getByRole('button', { name: 'Add rule' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByLabelText('Category', { exact: true }).selectOptions('fnb');
    await sheet.getByLabelText('From').fill('2026-12-09');
    await sheet.getByLabelText('Until').fill('2026-12-08');
    await sheet.getByRole('button', { name: 'Add rule' }).click();

    await expect.element(sheet.getByText('The end must be after the start.')).toBeVisible();

    await sheet.getByLabelText('Until').fill('');
    await sheet.getByRole('button', { name: 'Add rule' }).click();

    await expect.element(page.getByText('Rule added: Food and beverage.')).toBeInTheDocument();
    expect(a.addRule).toHaveBeenCalledWith(expect.objectContaining({ input: { reservationId: ID(50), match: { kind: 'category', category: 'fnb' }, targetFolioId: ID(2), validFrom: '2026-12-09', validTo: null } }));
  });

  it('says when a posted charge was routed', async () => {
    const a = { ...actions(), post: ok({ id: ID(40), totalMinor: '124300', windowNo: 2, routed: true }) };
    await render(panel({ actions: a }));
    await page.getByRole('button', { name: 'Post charge' }).click();
    await page.getByRole('dialog').getByLabelText('Unit price (NPR)').fill('1000');
    await page.getByRole('dialog').getByRole('button', { name: 'Post charge' }).click();

    await expect.element(page.getByText('Posted NPR 1,243.00 to window 2 by a routing rule.')).toBeInTheDocument();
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

describe('FolioPanel payments and refunds (Unit 4.4)', () => {
  const paid = (balanceMinor: string): FolioWindow => ({
    ...windows[0]!,
    balanceMinor,
    postings: [
      line(10, {}),
      line(20, {
        kind: 'payment',
        description: 'Payment · card_terminal',
        chargeCode: null,
        amountMinor: '-50000',
        unitAmountMinor: '50000',
        source: 'payment',
        payment: { id: ID(21), method: 'card_terminal', reference: 'AUTH 77', cardLast4: '4242', originalAmountMinor: null, originalCurrency: null, fxRate: null, refundedMinor: '10000' },
      }),
      line(22, {
        kind: 'payment',
        description: 'Payment · cash',
        chargeCode: null,
        amountMinor: '-1339213',
        unitAmountMinor: '1339213',
        source: 'payment',
        payment: { id: ID(23), method: 'cash', reference: null, cardLast4: null, originalAmountMinor: '10050', originalCurrency: 'USD', fxRate: '133.255000', refundedMinor: '0' },
      }),
    ],
  });
  const one = (w: FolioWindow, can: { collect: boolean; refund: boolean }, a = actions()) =>
    wrap(<FolioPanel gateways={[]} intents={[]} windows={[w]} charges={charges} currency="NPR" property={property} reservationId={ID(50)} confirmationNo="POK-100001" rules={[]} can={{ post: true, reverse: true, transfer: true, routing: true, ...can }} actions={a} />);

  it('takes foreign cash with its rate and shows what the folio is credited', async () => {
    const a = actions();
    await render(panel({ actions: a }));
    await page.getByRole('button', { name: 'Take payment' }).click();

    await expect.element(page.getByLabelText('Amount')).toHaveValue('1243.00');

    await page.getByLabelText('Currency').selectOptions('USD');
    await page.getByLabelText('Amount').fill('100');

    await expect.element(page.getByText('Enter the amount and rate to see what the folio is credited.')).toBeVisible();

    await page.getByLabelText('NPR per 1 USD').fill('133.25');

    await expect.element(page.getByText('The folio is credited NPR 13,325.00.')).toBeVisible();

    await page.getByRole('button', { name: 'Record payment' }).click();

    expect(a.pay).toHaveBeenCalledWith(expect.objectContaining({
      input: { folioId: ID(1), method: 'cash', amount: '100', currency: 'USD', fxRate: '133.25', reference: null, cardLast4: null },
    }));
    await expect.element(page.getByText('Payment of NPR 13,325.00 recorded.')).toBeVisible();
  });

  it('asks a card payment for the slip, and a bank transfer for its reference', async () => {
    await render(panel());
    await page.getByRole('button', { name: 'Take payment' }).click();

    await expect.element(page.getByLabelText('Reference (optional)')).not.toBeInTheDocument();

    await page.getByLabelText('Card terminal').click();

    await expect.element(page.getByLabelText('Last 4 digits of the card')).toBeVisible();
    await expect.element(page.getByLabelText('Approval code (optional)')).toBeVisible();
    await expect.element(page.getByLabelText('Currency')).toBeDisabled();

    await page.getByLabelText('Bank transfer').click();

    await expect.element(page.getByLabelText('Transfer reference')).toBeVisible();
    await expect.element(page.getByLabelText('Last 4 digits of the card')).not.toBeInTheDocument();
  });

  it('names each payment and refunds what is left of it', async () => {
    const a = actions();
    await render(one(paid('-1288913'), { collect: true, refund: true }, a));

    await expect.element(page.getByText('Payment · Card terminal')).toBeVisible();
    await expect.element(page.getByText('Card ending 4242 · AUTH 77')).toBeVisible();
    await expect.element(page.getByText('NPR 100.00 refunded')).toBeVisible();
    await expect.element(page.getByText('Paid USD 100.50 at 133.255')).toBeVisible();
    // Payments aren't reversed or moved like charges
    await expect.element(page.getByRole('button', { name: /^Reverse/ })).toHaveAccessibleName('Reverse Food');
    await expect.element(page.getByRole('checkbox')).toHaveAccessibleName('Select Food');

    await page.getByRole('button', { name: 'Refund the payment of NPR 500.00' }).click();

    await expect.element(page.getByRole('heading', { name: 'Refund payment' })).toBeVisible();
    await expect.element(page.getByLabelText('Amount to refund')).toHaveValue('400.00');

    await page.getByLabelText('Reason').fill('Guest overpaid');
    await page.getByRole('button', { name: 'Refund', exact: true }).click();

    expect(a.refund).toHaveBeenCalledWith(expect.objectContaining({
      input: { folioId: ID(1), paymentId: ID(21), method: 'card_terminal', amount: '400.00', reference: null, reason: 'Guest overpaid' },
    }));
    await expect.element(page.getByText('Refunded NPR 400.00.')).toBeVisible();
  });

  it('refunds a credit from the window', async () => {
    await render(one(paid('-1288913'), { collect: true, refund: true }));
    await page.getByRole('button', { name: 'Refund credit' }).click();

    await expect.element(page.getByText('Pay back what window 1 (Asha Gurung) holds in credit.')).toBeVisible();
    await expect.element(page.getByLabelText('Amount to refund')).toHaveValue('12889.13');
  });

  it('offers no refund without payment.refund', async () => {
    await render(one(paid('-1288913'), { collect: true, refund: false }));

    await expect.element(page.getByRole('button', { name: 'Take payment' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Refund credit' })).not.toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: /^Refund the payment/ })).not.toBeInTheDocument();
  });
});

describe('FolioPanel Khalti (Unit 4.5)', () => {
  const intent = (extra: Partial<IntentView>): IntentView => ({ id: ID(60), folioId: ID(1), provider: 'khalti', amountMinor: '124300', status: 'pending', paymentUrl: 'https://test-pay.khalti.com/?pidx=p1', expiresAt: '2026-12-07T12:00:00Z', failure: null, testMode: true, createdAt: '2026-12-07T11:00:00Z', ...extra });
  const khaltiPanel = (a = actions(), intents: IntentView[] = [], w = windows) => wrap(
    <FolioPanel gateways={['khalti']} intents={intents} windows={w} charges={charges} currency="NPR" property={property} reservationId={ID(50)} confirmationNo="POK-100001" rules={[]} can={{ post: true, reverse: true, transfer: true, routing: true, collect: true, refund: true }} actions={a} />,
  );

  it('offers Khalti only where it is set up', async () => {
    await render(panel());

    await expect.element(page.getByRole('button', { name: 'Take payment' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Collect via Khalti' })).not.toBeInTheDocument();
  });

  it('offers Razorpay and Stripe where they are set up, and links through the chosen one', async () => {
    const a = actions();
    await render(wrap(
      <FolioPanel gateways={['razorpay', 'stripe']} intents={[]} windows={windows} charges={charges} currency="INR" property={property} reservationId={ID(50)} confirmationNo="POK-100001" rules={[]} can={{ post: true, reverse: true, transfer: true, routing: true, collect: true, refund: true }} actions={a} />,
    ));

    await expect.element(page.getByRole('button', { name: 'Collect via Stripe' })).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Collect via Khalti' })).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Collect via Razorpay' }).click();
    await page.getByRole('button', { name: 'Create payment link' }).click();

    expect(a.createIntent).toHaveBeenCalledWith(expect.objectContaining({ input: expect.objectContaining({ provider: 'razorpay' }) }));
  });

  it('creates a link for the balance, then checks whether the guest paid', async () => {
    const a = actions();
    await render(khaltiPanel(a));
    await page.getByRole('button', { name: 'Collect via Khalti' }).click();

    await expect.element(page.getByLabelText('Amount')).toHaveValue('1243.00');

    await page.getByRole('button', { name: 'Create payment link' }).click();

    expect(a.createIntent).toHaveBeenCalledWith(expect.objectContaining({ input: { folioId: ID(1), provider: 'khalti', amount: '1243.00' } }));
    await expect.element(page.getByRole('heading', { name: 'Payment link ready' })).toBeVisible();
    await expect.element(page.getByLabelText('Link', { exact: true })).toHaveValue('https://test-pay.khalti.com/?pidx=abc');
    await expect.element(page.getByRole('link', { name: 'Open link' })).toHaveAttribute('href', 'https://test-pay.khalti.com/?pidx=abc');
    await expect.element(page.getByRole('button', { name: 'Copy link' })).toBeVisible();

    await page.getByRole('button', { name: 'Check status' }).click();

    expect(a.checkIntent).toHaveBeenCalledWith(expect.objectContaining({ input: { intentId: ID(47) } }));
    await expect.element(page.getByText('Not paid yet.')).toBeVisible();

    a.checkIntent.mockResolvedValue({ ok: true, data: { status: 'succeeded' } });
    await page.getByRole('button', { name: 'Check status' }).click();

    await expect.element(page.getByText('Khalti payment of NPR 1,243.00 received.')).toBeVisible();
  });

  it('explains a refused key and an amount under the minimum', async () => {
    const a = actions();
    a.createIntent.mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { provider: ['unauthorized'] } } });
    await render(khaltiPanel(a));
    await page.getByRole('button', { name: 'Collect via Khalti' }).click();
    await page.getByRole('button', { name: 'Create payment link' }).click();

    await expect.element(page.getByText('Khalti refused the secret key. Check it in Payment gateways.')).toBeVisible();

    a.createIntent.mockResolvedValue({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'x', fieldErrors: { amount: ['minimum', '10.00'] } } });
    await page.getByRole('button', { name: 'Create payment link' }).click();

    await expect.element(page.getByText('Khalti takes at least NPR 10.00.')).toBeVisible();
  });

  it('lists the window\'s requests, waiting ones with their link and a check', async () => {
    const a = actions();
    await render(khaltiPanel(a, [intent({}), intent({ id: ID(61), status: 'failed', failure: 'amount_mismatch', paymentUrl: null }), intent({ id: ID(62), folioId: ID(2) })]));

    await expect.element(page.getByRole('heading', { name: 'Online payments' })).toBeVisible();
    await expect.element(page.getByText('Waiting for the guest · test')).toBeVisible();
    await expect.element(page.getByText('Amount didn\'t match: not posted · test')).toBeVisible();
    // Window 2's request isn't listed under window 1
    expect(page.getByRole('listitem').filter({ hasText: 'Khalti ·' }).elements()).toHaveLength(2);

    await page.getByRole('button', { name: 'Check the Khalti payment of NPR 1,243.00' }).click();

    expect(a.checkIntent).toHaveBeenCalledWith(expect.objectContaining({ input: { intentId: ID(60) } }));
  });

  it('refunds a Khalti payment through Khalti by default, or by hand', async () => {
    const a = actions();
    const paidByKhalti: FolioWindow = {
      ...windows[0]!,
      balanceMinor: '-50000',
      postings: [line(20, { kind: 'payment', description: 'Payment · khalti', chargeCode: null, amountMinor: '-50000', unitAmountMinor: '50000', source: 'payment', payment: { id: ID(21), method: 'khalti', reference: 'TXN1', cardLast4: null, originalAmountMinor: null, originalCurrency: null, fxRate: null, refundedMinor: '0' } })],
    };
    await render(khaltiPanel(a, [], [paidByKhalti]));

    await expect.element(page.getByText('Payment · Khalti')).toBeVisible();

    await page.getByRole('button', { name: 'Refund the payment of NPR 500.00' }).click();

    await expect.element(page.getByLabelText('Send back through Khalti')).toBeChecked();
    await expect.element(page.getByLabelText('Paid back by')).not.toBeInTheDocument();

    await page.getByLabelText('Amount to refund').fill('200');
    await page.getByLabelText('Reason').fill('Late checkout waived');
    await page.getByRole('button', { name: 'Refund', exact: true }).click();

    expect(a.gatewayRefund).toHaveBeenCalledWith(expect.objectContaining({ input: { folioId: ID(1), paymentId: ID(21), amount: '200', reason: 'Late checkout waived' } }));
    expect(a.refund).not.toHaveBeenCalled();
  });
});

describe('FolioPanel Fonepay (Unit 4.6)', () => {
  const fonepayPanel = (a = actions()) => wrap(
    <FolioPanel gateways={['khalti', 'fonepay']} intents={[]} windows={windows} charges={charges} currency="NPR" property={property} reservationId={ID(50)} confirmationNo="POK-100001" rules={[]} can={{ post: true, reverse: true, transfer: true, routing: true, collect: true, refund: true }} actions={a} />,
  );

  it('shows a QR for the guest to scan and posts on its own once Fonepay confirms', async () => {
    const a = actions();
    a.createIntent.mockResolvedValue({ ok: true, data: { id: ID(48), provider: 'fonepay', paymentUrl: null, qrPayload: '000201010212265000116np.fonepay0104NBQM5303524540712430.005802NP6304ABCD', expiresAt: new Date(Date.now() + 15 * 60_000).toISOString(), amountMinor: '124300' } });
    await render(fonepayPanel(a));
    await page.getByRole('button', { name: 'Collect via Fonepay QR' }).click();
    await page.getByRole('button', { name: 'Show QR code' }).click();

    expect(a.createIntent).toHaveBeenCalledWith(expect.objectContaining({ input: { folioId: ID(1), provider: 'fonepay', amount: '1243.00' } }));
    await expect.element(page.getByRole('heading', { name: 'Scan to pay' })).toBeVisible();
    await expect.element(page.getByRole('img', { name: 'Fonepay QR code for NPR 1,243.00' })).toBeVisible();
    await expect.element(page.getByText('Waiting for the guest to pay…')).toBeVisible();
    // No link to copy: the QR is the payment
    await expect.element(page.getByRole('button', { name: 'Copy link' })).not.toBeInTheDocument();

    // The sheet asks by itself every few seconds
    a.checkIntent.mockResolvedValue({ ok: true, data: { status: 'succeeded' } });

    await expect.element(page.getByText('Fonepay payment of NPR 1,243.00 received.'), { timeout: 8000 }).toBeVisible();

    expect(a.checkIntent).toHaveBeenCalledWith(expect.objectContaining({ input: { intentId: ID(48) } }));
  });

  it('offers the Khalti link as a QR too', async () => {
    await render(fonepayPanel());
    await page.getByRole('button', { name: 'Collect via Khalti' }).click();
    await page.getByRole('button', { name: 'Create payment link' }).click();
    await page.getByText('Show as QR code').click();

    await expect.element(page.getByRole('img', { name: 'QR code of the Khalti link for NPR 1,243.00' })).toBeVisible();
  });
});
