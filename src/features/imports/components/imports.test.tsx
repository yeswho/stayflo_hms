import type { ImportBatchView } from '../queries';
import type { ImportDetailData } from './ImportDetail';
import type { ImportTargets } from './ImportsWorkspace';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { CSV_TYPE } from '../model';
import { ImportDetail } from './ImportDetail';
import { ImportsWorkspace } from './ImportsWorkspace';
import '@/styles/global.css';

const push = vi.fn();
const refresh = vi.fn();
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => ({ push, refresh }),
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

const KATHMANDU = '00000000-0000-4000-8000-0000000000a1';
const POKHARA = '00000000-0000-4000-8000-0000000000a2';
const BATCH = '00000000-0000-4000-8000-0000000000b1';
const targets: ImportTargets = { properties: [{ id: KATHMANDU, name: 'Kathmandu Thamel' }, { id: POKHARA, name: 'Pokhara Lakeside' }], guests: true, storage: true };
const batch = (extra: Partial<ImportBatchView> = {}): ImportBatchView => ({
  id: BATCH,
  entity: 'rooms',
  propertyId: KATHMANDU,
  propertyName: 'Kathmandu Thamel',
  status: 'parsed',
  fileName: 'rooms-from-old-pms.csv',
  fileFormat: 'csv',
  fileBytes: 48_213,
  rows: 812,
  skippedEmpty: 3,
  error: null,
  createdAt: '2026-12-08T04:15:00.000Z',
  updatedAt: '2026-12-08T04:15:04.000Z',
  ...extra,
});

function renderList(props: Partial<Parameters<typeof ImportsWorkspace>[0]> = {}) {
  const requestUpload = vi.fn(async () => ({ key: 'org/x/property/y/import_file/z.csv', url: 'https://bucket.example/put' }));
  const create = vi.fn(async () => ({ ok: true as const, data: { batchId: BATCH } }));
  return {
    requestUpload,
    create,
    screen: render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kathmandu">
        <ImportsWorkspace batches={[batch()]} targets={targets} timezone="Asia/Kathmandu" requestUpload={requestUpload} create={create} {...props} />
      </NextIntlClientProvider>,
    ),
  };
}

const file = (name: string, size = 64, type = '') => new File([new Uint8Array(size).fill(65)], name, { type });

afterEach(() => {
  vi.unstubAllGlobals();
  push.mockClear();
});

describe('imports list (Unit 6.1)', () => {
  it('lists batches with their kind, property, rows, status and start time in hotel time', async () => {
    renderList({ batches: [batch(), batch({ id: '00000000-0000-4000-8000-0000000000b2', entity: 'guests', propertyId: null, propertyName: null, status: 'failed', error: 'empty', rows: null, fileFormat: 'xlsx', fileName: 'guests.xlsx', fileBytes: 3_400_000 })] });

    await expect.element(page.getByRole('link', { name: 'rooms-from-old-pms.csv' })).toHaveAttribute('href', `/dashboard/imports/${BATCH}`);
    await expect.element(page.getByText('CSV · 47 KB')).toBeInTheDocument();
    await expect.element(page.getByText('XLSX · 3.2 MB')).toBeInTheDocument();
    await expect.element(page.getByRole('cell', { name: 'All properties' })).toBeInTheDocument();
    await expect.element(page.getByRole('cell', { name: '812' })).toBeInTheDocument();
    await expect.element(page.getByText('File read')).toBeInTheDocument();
    await expect.element(page.getByText('Failed')).toBeInTheDocument();
    // 04:15 UTC is 10:00 in Kathmandu
    await expect.element(page.getByText('8 Dec 2026, 10:00').first()).toBeInTheDocument();
  });

  it('starts from an empty state, and says why imports are off without storage', async () => {
    renderList({ batches: [], targets: { ...targets, storage: false } });

    await expect.element(page.getByText('No imports yet')).toBeInTheDocument();
    await expect.element(page.getByText('File storage isn\'t set up')).toBeInTheDocument();
    await expect.element(page.getByRole('button', { name: 'New import' })).toBeDisabled();
  });
});

describe('new import (Unit 6.1)', () => {
  it('uploads the file straight to storage, opens the batch and goes to it', async () => {
    const put = vi.fn(async () => new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', put);
    const { requestUpload, create } = renderList();

    await page.getByRole('button', { name: 'New import' }).click();
    await page.getByLabelText('Into which property?').selectOptions('Pokhara Lakeside');
    await userEvent.upload(page.getByLabelText('File'), file('Rooms 2026.CSV', 120, 'application/vnd.ms-excel'));

    await expect.element(page.getByText('Rooms 2026.CSV · 120 B')).toBeInTheDocument();

    await page.getByRole('button', { name: 'Upload and read' }).click();

    await vi.waitFor(() => expect(push).toHaveBeenCalledWith(`/dashboard/imports/${BATCH}`));

    const meta = { entity: 'rooms', propertyId: POKHARA, fileName: 'Rooms 2026.CSV', contentType: CSV_TYPE, bytes: 120 };

    expect(requestUpload).toHaveBeenCalledWith(meta);
    // The type is decided by the name, whatever the browser called it
    expect(put).toHaveBeenCalledWith('https://bucket.example/put', expect.objectContaining({ method: 'PUT', headers: { 'Content-Type': CSV_TYPE } }));
    expect(create).toHaveBeenCalledWith({ input: { ...meta, fileKey: 'org/x/property/y/import_file/z.csv' }, idempotencyKey: expect.any(String) });
  });

  it('imports guests for the group, without a property', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })));
    const { requestUpload } = renderList();

    await page.getByRole('button', { name: 'New import' }).click();
    await page.getByRole('radio', { name: /Guests/ }).click();

    await expect.element(page.getByLabelText('Into which property?')).not.toBeInTheDocument();
    await expect.element(page.getByText(/aren't imported into one property/)).toBeInTheDocument();

    await userEvent.upload(page.getByLabelText('File'), file('guests.xlsx'));
    await page.getByRole('button', { name: 'Upload and read' }).click();

    await vi.waitFor(() => expect(requestUpload).toHaveBeenCalledWith(expect.objectContaining({ entity: 'guests', propertyId: null })));
  });

  it('checks the file before uploading anything', async () => {
    const { requestUpload } = renderList();
    await page.getByRole('button', { name: 'New import' }).click();

    await page.getByRole('button', { name: 'Upload and read' }).click();

    await expect.element(page.getByText('Choose a file.')).toBeInTheDocument();

    await userEvent.upload(page.getByLabelText('File'), file('rooms.pdf'));
    await page.getByRole('button', { name: 'Upload and read' }).click();

    await expect.element(page.getByText('Use a .csv or .xlsx file. Save other formats as one of these first.')).toBeInTheDocument();
    await expect.element(page.getByLabelText('File')).toHaveAttribute('aria-invalid', 'true');
    expect(requestUpload).not.toHaveBeenCalled();
  });

  it('points at the import already in progress when the slot is taken', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })));
    const busy = '00000000-0000-4000-8000-0000000000b9';
    renderList({ create: vi.fn(async () => ({ ok: false as const, error: { code: 'CONFLICT' as const, message: 'busy', fieldErrors: { entity: ['busy'], batchId: [busy] } } })) });

    await page.getByRole('button', { name: 'New import' }).click();
    await userEvent.upload(page.getByLabelText('File'), file('rooms.csv'));
    await page.getByRole('button', { name: 'Upload and read' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent(/already in progress here/);
    await expect.element(page.getByRole('link', { name: 'Open it' })).toHaveAttribute('href', `/dashboard/imports/${busy}`);
    expect(push).not.toHaveBeenCalled();
  });

  it('says so when the upload to storage fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 403 })));
    const { create } = renderList();

    await page.getByRole('button', { name: 'New import' }).click();
    await userEvent.upload(page.getByLabelText('File'), file('rooms.csv'));
    await page.getByRole('button', { name: 'Upload and read' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('The upload didn\'t go through. Check your connection and try again.');
    expect(create).not.toHaveBeenCalled();
  });
});

describe('import detail (Unit 6.1)', () => {
  const detail = (extra: Partial<ImportBatchView> = {}, rows = 2): ImportDetailData => ({
    batch: batch(extra),
    columns: ['Room', 'Type', 'Floor'],
    preview: [{ rowNo: 2, cells: ['101', 'DLX', '1'] }, { rowNo: 4, cells: ['102', 'DLX', ''] }].slice(0, rows),
  });
  const renderDetail = (data: ImportDetailData, discard = vi.fn(async () => ({ ok: true as const, data: { batchId: BATCH } }))) => {
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kathmandu">
        <ImportDetail detail={data} timezone="Asia/Kathmandu" discard={discard} />
      </NextIntlClientProvider>,
    );
    return discard;
  };

  it('shows the batch\'s facts and its first rows with sheet row numbers', async () => {
    renderDetail(detail());

    await expect.element(page.getByRole('heading', { level: 1, name: 'rooms-from-old-pms.csv' })).toBeInTheDocument();
    await expect.element(page.getByText('Rooms & room types · Kathmandu Thamel')).toBeInTheDocument();
    await expect.element(page.getByText('Blank rows skipped')).toBeInTheDocument();
    await expect.element(page.getByRole('columnheader', { name: 'Floor' })).toBeInTheDocument();
    await expect.element(page.getByRole('rowheader', { name: '4' })).toBeInTheDocument();
    await expect.element(page.getByText(/The first 2 of 812 rows/)).toBeInTheDocument();
  });

  it('says why a file failed', async () => {
    renderDetail(detail({ status: 'failed', error: 'too_many_rows', rows: null }, 0));

    await expect.element(page.getByRole('alert')).toHaveTextContent('The file has more than 50,000 rows. Split it into smaller files.');
    await expect.element(page.getByRole('button', { name: 'Discard' })).not.toBeInTheDocument();
  });

  it('shows the file being read', async () => {
    renderDetail(detail({ status: 'uploaded', rows: null, skippedEmpty: null }, 0));

    await expect.element(page.getByRole('status')).toHaveTextContent('Reading your file…');
  });

  it('discards after a confirmation', async () => {
    const discard = renderDetail(detail());

    await page.getByRole('button', { name: 'Discard' }).click();

    await expect.element(page.getByRole('alertdialog')).toHaveTextContent(/nothing in your hotel's data changes/);

    await page.getByRole('alertdialog').getByRole('button', { name: 'Discard' }).click();

    await vi.waitFor(() => expect(discard).toHaveBeenCalledWith({ input: { batchId: BATCH } }));

    expect(refresh).toHaveBeenCalled();
  });
});
