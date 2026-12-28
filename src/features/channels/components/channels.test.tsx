import type { ChannelConnectionView, SyncLogRow } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { ChannelSettings } from './ChannelSettings';
import '@/styles/global.css';

vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  Link: (props: { href: string; className?: string; children: React.ReactNode }) => <a href={props.href} className={props.className}>{props.children}</a>,
}));

const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000099' };
const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const connection = (extra: Partial<ChannelConnectionView> = {}): ChannelConnectionView => ({
  id: '00000000-0000-4000-8000-0000000000c1',
  provider: 'channex',
  status: 'draft',
  testMode: true,
  partnerPropertyId: '716305c4-561a-4561-a187-7f5b8aeb5920',
  partnerPropertyName: 'Pokhara on Channex',
  lastCheckedAt: '2026-12-07T10:00:00Z',
  lastOkAt: '2026-12-07T10:00:00Z',
  lastError: null,
  createdAt: '2026-12-07T10:00:00Z',
  keySavedAt: '2026-12-07T10:00:00Z',
  lastSync: null,
  waiting: 0,
  health: { lastPushOkAt: null, lastPullAt: null, rejectedDay: 0, failedDay: 0, attention: 0, errorSince: null },
  ...extra,
});
const actions = () => ({
  connect: vi.fn().mockResolvedValue({ ok: true, data: { id: 'x', status: 'draft' } }),
  test: vi.fn().mockResolvedValue({ ok: true, data: { ok: true, status: 'draft' } }),
  disconnect: vi.fn().mockResolvedValue({ ok: true, data: {} }),
  refreshCatalog: vi.fn().mockResolvedValue({ ok: true, data: {} }),
  saveMapping: vi.fn().mockResolvedValue({ ok: true, data: {} }),
  setStatus: vi.fn().mockResolvedValue({ ok: true, data: {} }),
  resync: vi.fn().mockResolvedValue({ ok: true, data: {} }),
});
const choices = { roomTypes: [], plans: [] };
const settings = (props: { connections?: ChannelConnectionView[]; allowFake?: boolean; actions: ReturnType<typeof actions>; logs?: Record<string, SyncLogRow[]>; simulate?: React.ComponentProps<typeof ChannelSettings>['simulate'] }) => (
  <ChannelSettings connections={props.connections ?? []} property={property} timezone="Asia/Kathmandu" encryptionReady allowFake={props.allowFake ?? false} mappings={{}} choices={choices} logs={props.logs ?? {}} simulate={props.simulate} {...props.actions} />
);

describe('ChannelSettings (Unit 9.1)', () => {
  it('connects Channex in a side sheet with a write-only key, sandbox by default', async () => {
    const a = actions();
    await render(wrap(settings({ actions: a })));

    await expect.element(page.getByText('No channel manager connected')).toBeVisible();
    await expect.element(page.getByRole('button', { name: 'Connect Fake channel (testing)' })).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Connect Channex' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByLabelText('Property ID').fill('716305c4-561a-4561-a187-7f5b8aeb5920');
    await sheet.getByLabelText('API key').fill('channex_api_key_abcdef123456');

    await expect.element(sheet.getByLabelText('API key')).toHaveAttribute('type', 'password');
    await expect.element(sheet.getByLabelText('Sandbox')).toBeChecked();

    await sheet.getByRole('button', { name: 'Save and check' }).click();

    expect(a.connect).toHaveBeenCalledWith(expect.objectContaining({ input: { provider: 'channex', testMode: true, partnerPropertyId: '716305c4-561a-4561-a187-7f5b8aeb5920', apiKey: 'channex_api_key_abcdef123456' } }));
  });

  it('shows the partner\'s refusal on the field it concerns', async () => {
    const a = actions();
    a.connect.mockResolvedValue({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'x', fieldErrors: { apiKey: ['unauthorized'] } } });
    await render(wrap(settings({ actions: a })));

    await page.getByRole('button', { name: 'Connect Channex' }).click();
    await page.getByLabelText('Property ID').fill('716305c4');
    await page.getByLabelText('API key').fill('channex_api_key_abcdef123456');
    await page.getByRole('button', { name: 'Save and check' }).click();

    await expect.element(page.getByText('The API key was refused.')).toBeVisible();
  });

  it('shows a connection, checks it again and asks before disconnecting', async () => {
    const a = actions();
    a.test.mockResolvedValue({ ok: true, data: { ok: false, reason: 'unavailable', status: 'draft' } });
    await render(wrap(settings({ actions: a, connections: [connection({ lastError: 'unauthorized' })] })));

    await expect.element(page.getByRole('heading', { name: 'Channex' })).toBeVisible();
    await expect.element(page.getByText('Connected · not syncing yet')).toBeVisible();
    await expect.element(page.getByText('Pokhara on Channex')).toBeVisible();
    await expect.element(page.getByText('The API key was refused.')).toBeVisible();

    await page.getByRole('button', { name: 'Check connection' }).click();

    expect(a.test).toHaveBeenCalledWith(expect.objectContaining({ input: { connectionId: '00000000-0000-4000-8000-0000000000c1' } }));
    await expect.element(page.getByText('The check failed: The partner couldn\'t be reached. Try again.')).toBeVisible();

    await page.getByRole('button', { name: 'Disconnect', exact: true }).click();

    await expect.element(page.getByRole('dialog').getByText('Disconnect Channex?')).toBeVisible();

    await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click();

    expect(a.disconnect).toHaveBeenCalledWith(expect.objectContaining({ input: { connectionId: '00000000-0000-4000-8000-0000000000c1' } }));
  });

  it('offers the fake channel only when allowed, without a key or live mode', async () => {
    const a = actions();
    await render(wrap(settings({ actions: a, allowFake: true })));

    await page.getByRole('button', { name: 'Connect Fake channel (testing)' }).click();
    await page.getByLabelText('Property ID').fill('fake-demo');

    await expect.element(page.getByLabelText('API key')).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Save and check' }).click();

    expect(a.connect).toHaveBeenCalledWith(expect.objectContaining({ input: { provider: 'fake', testMode: true, partnerPropertyId: 'fake-demo', apiKey: null } }));
  });
});

describe('mapping sheet (Unit 9.2)', () => {
  const catalog = {
    rooms: [{ code: 'ch-dbl', name: 'Double room', occupancy: 2, rooms: 10 }, { code: 'ch-twn', name: 'Twin room', occupancy: 2, rooms: 8 }],
    rates: [
      { code: 'ch-dbl-bar', name: 'Best available', roomCode: 'ch-dbl', currency: null, occupancies: [1, 2] },
      { code: 'ch-twn-bar', name: 'Twin flexible', roomCode: 'ch-twn', currency: null, occupancies: [2] },
    ],
  };
  const mappingChoices = {
    roomTypes: [{ id: '00000000-0000-4000-8000-0000000000a1', code: 'DLX', name: 'Deluxe', baseOccupancy: 2, maxOccupancy: 2, isActive: true }],
    plans: [{ id: '00000000-0000-4000-8000-0000000000b1', code: 'BAR', name: 'Best available', parentId: null, isActive: true }],
  };
  const render2 = (a: ReturnType<typeof actions>, mapping: object) => render(wrap(
    <ChannelSettings connections={[connection()]} property={property} timezone="Asia/Kathmandu" encryptionReady allowFake={false} mappings={{ [connection().id]: { catalog, catalogFetchedAt: '2026-12-07T10:00:00Z', rooms: [], rates: [], ...mapping } as never }} choices={mappingChoices} logs={{}} {...a} />,
  ));

  it('maps a channel room and rate with a markup, and saves the whole table', async () => {
    const a = actions();
    await render2(a, {});

    await expect.element(page.getByText('0 of 2 channel rates mapped')).toBeVisible();

    await page.getByRole('button', { name: 'Map rooms and rates' }).click();
    const sheet = page.getByRole('dialog');

    await expect.element(sheet.getByLabelText('Rate plan for Best available, Double room')).toBeDisabled();

    await sheet.getByLabelText('Room type for Double room').selectOptions('DLX · Deluxe');
    await sheet.getByLabelText('Rate plan for Best available, Double room').selectOptions('BAR · Best available');
    await sheet.getByLabelText('Markup for Best available, in percent').fill('15');

    await expect.element(sheet.getByText('1 of 2 rates sold')).toBeVisible();

    await sheet.getByRole('button', { name: 'Save mapping' }).click();

    expect(a.saveMapping).toHaveBeenCalledWith(expect.objectContaining({ input: {
      connectionId: connection().id,
      rooms: [{ channelRoomCode: 'ch-dbl', roomTypeId: mappingChoices.roomTypes[0]!.id }, { channelRoomCode: 'ch-twn', roomTypeId: null }],
      rates: [
        { channelRateCode: 'ch-dbl-bar', ratePlanId: mappingChoices.plans[0]!.id, occupancy: 2, markupBps: 1500, active: true },
        { channelRateCode: 'ch-twn-bar', ratePlanId: null, occupancy: 2, markupBps: 0, active: true },
      ],
    } }));
  });

  it('checks the markup before sending, shows server problems on their row, and lists broken mappings', async () => {
    const a = actions();
    a.saveMapping.mockResolvedValue({ ok: false, error: { code: 'VALIDATION_ERROR', message: 'x', fieldErrors: { 'rates.0.ratePlanId': ['parent_not_pushable'] } } });
    await render2(a, {
      rooms: [{ channelRoomCode: 'ch-dbl', roomTypeId: mappingChoices.roomTypes[0]!.id, broken: false }],
      rates: [
        { channelRoomCode: 'ch-dbl', channelRateCode: 'ch-dbl-bar', ratePlanId: mappingChoices.plans[0]!.id, occupancy: 2, markupBps: 0, active: true, broken: false },
        { channelRoomCode: 'ch-old', channelRateCode: 'ch-old-bar', ratePlanId: mappingChoices.plans[0]!.id, occupancy: 2, markupBps: 0, active: true, broken: true },
      ],
    });

    await expect.element(page.getByText('1 mapping is no longer on the channel')).toBeVisible();

    await page.getByRole('button', { name: 'Map rooms and rates' }).click();
    const sheet = page.getByRole('dialog');

    await expect.element(sheet.getByText('No longer on Channex')).toBeVisible();
    await expect.element(sheet.getByText('ch-old-bar')).toBeVisible();

    await sheet.getByLabelText('Markup for Best available, in percent').fill('200');
    await sheet.getByRole('button', { name: 'Save mapping' }).click();

    await expect.element(sheet.getByText('Use a percentage from −50 to 100, such as 15 or 12.5.')).toBeVisible();
    expect(a.saveMapping).not.toHaveBeenCalled();

    await sheet.getByLabelText('Markup for Best available, in percent').fill('-10');
    await sheet.getByRole('button', { name: 'Save mapping' }).click();

    await expect.element(sheet.getByText('This plan\'s price comes from a plan that is switched off.')).toBeVisible();
    await expect.element(sheet.getByLabelText('Rate plan for Best available, Double room')).toHaveAttribute('aria-invalid', 'true');
  });

  it('reads the catalogue when there is none, and starts syncing from the card', async () => {
    const a = actions();
    a.setStatus.mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { status: ['needs_mapping'] } } });
    await render2(a, { catalog: null, catalogFetchedAt: null });

    await expect.element(page.getByText('Not read yet')).toBeVisible();

    await page.getByRole('button', { name: 'Start syncing' }).click();

    await expect.element(page.getByText('Map at least one room type with a rate plan first.')).toBeVisible();

    await page.getByRole('button', { name: 'Map rooms and rates' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Read rooms and rates' }).click();

    expect(a.refreshCatalog).toHaveBeenCalledWith(expect.objectContaining({ input: { connectionId: connection().id } }));
  });
});

describe('Channel health (Unit 9.5)', () => {
  const log = (extra: Partial<SyncLogRow>): SyncLogRow => ({ id: crypto.randomUUID(), startedAt: '2026-12-07T10:00:00Z', durationMs: 420, dirtyRows: 3, items: 3, rejected: 0, rejections: [], error: null, ...extra });
  const failing = connection({
    status: 'error',
    lastError: 'unavailable',
    health: { lastPushOkAt: '2026-12-07T09:00:00Z', lastPullAt: '2026-12-07T10:02:00Z', rejectedDay: 2, failedDay: 1, attention: 1, errorSince: '2026-12-07T09:30:00Z' },
  });

  it('shows how long it has been failing, the last good push and pull, and what waits', async () => {
    await render(wrap(settings({ connections: [failing], actions: actions() })));

    await expect.element(page.getByText('Failing since 7 Dec 2026, 15:15')).toBeVisible();
    await expect.element(page.getByText('Last good push 7 Dec 2026, 14:45')).toBeVisible();
    await expect.element(page.getByText('Bookings last read 7 Dec 2026, 15:47')).toBeVisible();
    await expect.element(page.getByRole('link', { name: '1 OTA booking needs attention' })).toHaveAttribute('href', '/dashboard/pokhara/channel-bookings');
  });

  it('opens the sync log filtered to problems from the refusal count', async () => {
    const logs = { [failing.id]: [log({ items: 12 }), log({ rejected: 2, rejections: [{ code: 'fake-dbl-bar', date: '2026-12-09', reason: 'Rate below minimum' }] }), log({ error: 'unavailable', items: 0 })] };
    await render(wrap(settings({ connections: [failing], actions: actions(), logs })));
    await page.getByRole('button', { name: '2 items refused, 1 push failed in 24 hours' }).click();

    await expect.element(page.getByRole('checkbox', { name: 'Problems only' })).toBeChecked();
    await expect.element(page.getByText('fake-dbl-bar · 2026-12-09')).toBeVisible();
    expect(page.getByRole('row').elements()).toHaveLength(3);

    await page.getByRole('checkbox', { name: 'Problems only' }).click();

    expect(page.getByRole('row').elements()).toHaveLength(4);
  });

  it('simulates a booking on the fake channel only', async () => {
    const simulate = vi.fn().mockResolvedValue({ ok: true, data: { otaCode: '4012558221' } });
    await render(wrap(settings({ connections: [connection({ provider: 'fake', status: 'active' })], actions: actions(), simulate, allowFake: true })));
    await page.getByRole('button', { name: 'Simulate a booking' }).click();

    await expect.element(page.getByRole('status')).toHaveTextContent('Booking 4012558221 sent.');
    expect(simulate.mock.calls[0]![0]).toMatchObject({ ...property, input: { connectionId: connection().id } });
  });
});
