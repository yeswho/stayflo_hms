import type { RoomActions, RoomRow, RoomTypeRow } from './types';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { RoomsWorkspace } from './RoomsWorkspace';

const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000001' };
const DLX = '00000000-0000-4000-8000-0000000000d1';
const STE = '00000000-0000-4000-8000-0000000000e1';

const types: RoomTypeRow[] = [
  { id: DLX, code: 'DLX', name: 'Deluxe Double', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3, maxChildren: 1, sort: 0, isActive: true },
  { id: STE, code: 'STE', name: 'Suite', baseOccupancy: 2, maxOccupancy: 4, maxAdults: 4, maxChildren: 2, sort: 1, isActive: true },
];
const rooms: RoomRow[] = [
  { id: 'r1', number: '101', floor: '1', roomTypeId: DLX, features: ['balcony'], isActive: true },
  { id: 'r2', number: '102', floor: '1', roomTypeId: DLX, features: [], isActive: false },
  { id: 'r3', number: '501', floor: '5', roomTypeId: STE, features: ['jacuzzi'], isActive: true },
];

const ok = (data: unknown = {}) => vi.fn().mockResolvedValue({ ok: true, data });
const actionsWith = (overrides: Partial<RoomActions> = {}): RoomActions => ({
  createRoomType: ok({ id: 'new' }),
  updateRoomType: ok(),
  setRoomTypeActive: ok(),
  createRoom: ok({ id: 'new' }),
  bulkAddRooms: ok({ count: 0 }),
  updateRoom: ok(),
  setRoomActive: ok(),
  ...overrides,
});

function renderWorkspace(props: Partial<Parameters<typeof RoomsWorkspace>[0]> = {}) {
  const onChanged = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <RoomsWorkspace property={property} types={types} rooms={rooms} onChanged={onChanged} {...props} />
    </NextIntlClientProvider>,
  );
  return onChanged;
}

describe('RoomsWorkspace', () => {
  it('lists types with active room counts and rooms grouped by type, read-only without actions', async () => {
    renderWorkspace();

    const dlx = page.getByRole('row', { name: /Deluxe Double/ }).first();

    await expect.element(dlx).toHaveTextContent('DLX');
    await expect.element(page.getByText('· Deluxe Double ·')).toBeInTheDocument();
    await expect.element(page.getByText('2 rooms')).toBeInTheDocument();
    await expect.element(page.getByText('1 room', { exact: true })).toBeInTheDocument();
    await expect.element(page.getByRole('rowheader', { name: '102' })).toBeInTheDocument();
    await expect.element(page.getByText('Inactive')).toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: /Add|Edit/ }).first()).not.toBeInTheDocument();
  });

  it('teaches the first step on an empty property, then creates a type with a normalised code', async () => {
    const actions = actionsWith();
    const onChanged = renderWorkspace({ types: [], rooms: [], actions });

    await expect.element(page.getByText('No room types yet')).toBeInTheDocument();

    await page.getByRole('button', { name: 'Add room type' }).click();
    await userEvent.fill(page.getByLabelText('Code'), ' dlx ');
    await userEvent.fill(page.getByLabelText('Name'), 'Deluxe Double');
    await page.getByRole('dialog').getByRole('button', { name: 'Add room type' }).click();

    expect(actions.createRoomType).toHaveBeenCalledWith(expect.objectContaining({
      ...property,
      input: expect.objectContaining({ code: 'DLX', name: 'Deluxe Double', maxOccupancy: 2, baseOccupancy: 2 }),
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
    }));

    await expect.element(page.getByRole('status')).toHaveTextContent('Room type added.');

    expect(onChanged).toHaveBeenCalledOnce();
  });

  it('flags impossible occupancy on the field before calling the server', async () => {
    const actions = actionsWith();
    renderWorkspace({ actions });

    await page.getByRole('button', { name: 'Edit room type DLX' }).click();
    await userEvent.fill(page.getByLabelText('Included in rate'), '5');
    await page.getByRole('button', { name: 'Save' }).click();

    await expect.element(page.getByLabelText('Included in rate')).toHaveAttribute('aria-invalid', 'true');
    await expect.element(page.getByText('From 1 up to the maximum.')).toBeInTheDocument();

    expect(actions.updateRoomType).not.toHaveBeenCalled();
  });

  it('previews a bulk range and adds it', async () => {
    const actions = actionsWith({ bulkAddRooms: ok({ count: 12 }) });
    renderWorkspace({ actions });

    await page.getByRole('button', { name: 'Add rooms' }).click();
    await userEvent.fill(page.getByLabelText('From'), '101');
    await userEvent.fill(page.getByLabelText('To'), '112');

    await expect.element(page.getByText('Adds 12 rooms:')).toBeInTheDocument();
    await expect.element(page.getByText('101–112')).toBeInTheDocument();

    await page.getByRole('button', { name: 'Add 12 rooms' }).click();

    expect(actions.bulkAddRooms).toHaveBeenCalledWith(expect.objectContaining({
      input: expect.objectContaining({ roomTypeId: DLX, from: 101, to: 112, prefix: '' }),
    }));

    await expect.element(page.getByRole('status')).toHaveTextContent('12 rooms added.');
  });

  it('names the numbers that already exist, in the user\'s language rather than the server\'s', async () => {
    const actions = actionsWith({
      bulkAddRooms: vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'server text', fieldErrors: { from: ['taken'], taken: ['105', '106'] } } }),
    });
    renderWorkspace({ actions });

    await page.getByRole('button', { name: 'Add rooms' }).click();
    await userEvent.fill(page.getByLabelText('From'), '101');
    await userEvent.fill(page.getByLabelText('To'), '110');
    await page.getByRole('button', { name: 'Add 10 rooms' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('These room numbers already exist: 105, 106.');
    await expect.element(page.getByText('server text')).not.toBeInTheDocument();
  });

  it('explains why a type with rooms can\'t be deactivated', async () => {
    const actions = actionsWith({ setRoomTypeActive: vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x' } }) });
    renderWorkspace({ actions });

    await page.getByRole('button', { name: 'Edit room type STE' }).click();
    await page.getByRole('button', { name: 'Deactivate' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('Rooms still use this type. Move or deactivate them first.');

    expect(actions.setRoomTypeActive).toHaveBeenCalledWith({ ...property, input: { id: STE, active: false } });
  });
});
