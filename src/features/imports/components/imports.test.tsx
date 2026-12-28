import type { ImportBatchView, ImportTemplateView, ReportRow } from '../queries';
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
  counts: { rows: 812, skippedEmpty: 3 },
  blockers: [],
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
    mapping: null,
    templateId: null,
    currency: 'NPR',
    country: 'NP',
    templates: [],
  });
  const renderDetail = (data: ImportDetailData, discard = vi.fn(async () => ({ ok: true as const, data: { batchId: BATCH } }))) => {
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kathmandu">
        <ImportDetail detail={data} report={null} timezone="Asia/Kathmandu" discard={discard} saveMapping={vi.fn()} saveTemplate={vi.fn()} validate={vi.fn()} commit={vi.fn()} rollback={vi.fn()} problemsFile={vi.fn()} />
      </NextIntlClientProvider>,
    );
    return discard;
  };

  it('shows the batch\'s facts and, past mapping, its first rows with sheet row numbers', async () => {
    renderDetail(detail({ status: 'validating' }));

    await expect.element(page.getByRole('heading', { level: 1, name: 'rooms-from-old-pms.csv' })).toBeInTheDocument();
    await expect.element(page.getByText('Rooms & room types · Kathmandu Thamel')).toBeInTheDocument();
    await expect.element(page.getByText('Blank rows skipped')).toBeInTheDocument();
    await expect.element(page.getByRole('columnheader', { name: 'Floor' })).toBeInTheDocument();
    await expect.element(page.getByRole('rowheader', { name: '4' })).toBeInTheDocument();
    await expect.element(page.getByText('The first 2 rows, as read from the file.')).toBeInTheDocument();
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

describe('column mapping (Unit 6.2)', () => {
  type Detail = ImportDetailData;
  const ok = (data: unknown) => vi.fn(async (_call: unknown) => ({ ok: true as const, data }));
  const renderMapper = (data: Omit<Partial<Detail>, 'batch'> & { batch?: Partial<ImportBatchView> }, actions: { save?: ReturnType<typeof ok>; saveTemplate?: ReturnType<typeof ok>; validate?: ReturnType<typeof ok> } = {}) => {
    const save = actions.save ?? ok({ batchId: BATCH });
    const saveTemplate = actions.saveTemplate ?? ok({ templateId: '00000000-0000-4000-8000-0000000000c1', replaced: false });
    const { batch: batchExtra, ...rest } = data;
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kathmandu">
        <ImportDetail
          detail={{ batch: batch(batchExtra), columns: ['Room', 'Type', 'Floor'], preview: [{ rowNo: 2, cells: ['101', 'dlx', '1'] }, { rowNo: 3, cells: ['10 2', 'DLX', ''] }], mapping: null, templateId: null, currency: 'NPR', country: 'NP', templates: [], ...rest }}
          timezone="Asia/Kathmandu"
          discard={vi.fn()}
          saveMapping={save}
          saveTemplate={saveTemplate}
          validate={actions.validate ?? ok({ batchId: BATCH })}
          report={null}
          commit={vi.fn()}
          rollback={vi.fn()}
          problemsFile={vi.fn()}
        />
      </NextIntlClientProvider>,
    );
    return { save, saveTemplate };
  };

  it('starts from the headings\' suggestions, previews the rows as they will read, and saves', async () => {
    const { save } = renderMapper({});

    await expect.element(page.getByLabelText('Room number')).toHaveValue('Room');
    await expect.element(page.getByLabelText('Room type code')).toHaveValue('Type');
    await expect.element(page.getByLabelText('Max adults')).toHaveValue('');
    await expect.element(page.getByText('Every required field is matched.')).toBeInTheDocument();
    // Codes come out uppercased; a room number with a space can't be read, and says so
    await expect.element(page.getByRole('row', { name: /^2 101 DLX 1$/ })).toBeInTheDocument();
    await expect.element(page.getByTitle('Only letters, digits and hyphens').last()).toHaveTextContent('10 2');
    await expect.element(page.getByText(/1 row has cells StayFlo can't read/)).toBeInTheDocument();

    await page.getByRole('button', { name: 'Save mapping' }).click();

    await vi.waitFor(() => expect(save).toHaveBeenCalledWith({
      input: { batchId: BATCH, templateId: null, mapping: { room_number: { column: 'Room' }, room_type_code: { column: 'Type' }, floor: { column: 'Floor' } } },
    }));

    await expect.element(page.getByText('Mapping saved.')).toBeInTheDocument();
  });

  it('won\'t save with a required field unmatched, and says which', async () => {
    const { save } = renderMapper({});

    await page.getByLabelText('Room type code').selectOptions('');

    await expect.element(page.getByText('1 required field still to match.')).toBeInTheDocument();
    await expect.element(page.getByText('Not imported: Type')).toBeInTheDocument();

    await page.getByRole('button', { name: 'Save mapping' }).click();

    await expect.element(page.getByLabelText('Room type code')).toHaveAttribute('aria-invalid', 'true');
    await expect.element(page.getByText('Match a column for this field.')).toBeInTheDocument();
    expect(save).not.toHaveBeenCalled();
  });

  it('reads BS dates as AD, and the format can be changed', async () => {
    renderMapper({
      batch: { entity: 'reservations' },
      columns: ['Guest', 'Check-in', 'Nights', 'Type'],
      preview: [{ rowNo: 2, cells: ['Sita Sharma', '2081-04-01', '3', 'DLX'] }],
    });

    await expect.element(page.getByLabelText('Arrival: date format')).toHaveValue('bs');
    await expect.element(page.getByRole('cell', { name: '2024-07-16' }).first()).toBeInTheDocument();
    await expect.element(page.getByRole('cell', { name: /^Sita\W+Sharma$/ }).first()).toBeInTheDocument();

    await page.getByLabelText('Arrival: date format').selectOptions('ymd');

    await expect.element(page.getByRole('cell', { name: '2081-04-01' }).first()).toBeInTheDocument();
  });

  it('prices are read in the property\'s currency, and too many decimals is an error', async () => {
    renderMapper({
      batch: { entity: 'menu_items' },
      columns: ['Item', 'Category', 'Charge code', 'Price'],
      preview: [{ rowNo: 2, cells: ['Momo', 'Mains', 'food', '450.50'] }, { rowNo: 3, cells: ['Tea', 'Drinks', 'bev', '12.345'] }],
    });

    await expect.element(page.getByText('In NPR')).toBeInTheDocument();
    await expect.element(page.getByRole('cell', { name: 'NPR 450.50' }).first()).toBeInTheDocument();
    await expect.element(page.getByTitle('Too many decimals for the currency')).toHaveTextContent('12.345');
  });

  it('applies a template by heading, and saves the mapping as one', async () => {
    const templates: ImportTemplateView[] = [{ id: '00000000-0000-4000-8000-0000000000c9', name: 'Old PMS', mapping: { room_number: { column: 'Room' }, floor: { column: 'Level' } } }];
    const { saveTemplate } = renderMapper({ templates });

    await page.getByLabelText('Template').selectOptions('Old PMS');
    await page.getByRole('button', { name: 'Apply' }).click();

    await expect.element(page.getByRole('status').first()).toHaveTextContent('Applied “Old PMS”. One of its columns isn\'t in this file.');
    await expect.element(page.getByLabelText('Room type code')).toHaveValue('');
    await expect.element(page.getByLabelText('Floor', { exact: true })).toHaveValue('');

    await page.getByLabelText('Room type code').selectOptions('Type');
    await page.getByRole('button', { name: 'Save as template' }).click();
    await page.getByLabelText('Template name').fill('old pms');

    await expect.element(page.getByText('A template with this name exists; saving replaces it.')).toBeInTheDocument();

    await page.getByRole('button', { name: 'Replace template' }).click();

    await vi.waitFor(() => expect(saveTemplate).toHaveBeenCalledWith({ input: { entity: 'rooms', name: 'old pms', mapping: { room_number: { column: 'Room' }, room_type_code: { column: 'Type' } } } }));

    await expect.element(page.getByText('Saved as template “old pms”.')).toBeInTheDocument();
  });
});

describe('check and report (Unit 6.3)', () => {
  const menuMapping = { name: { column: 'Item' }, price: { column: 'Price' }, code: { column: 'Code' } };
  const reportRows: ReportRow[] = [
    { rowNo: 2, status: 'valid', cells: ['Momo', '450.50', 'MOMO-C'], values: { name: 'Momo', price: '45050', code: 'MOMO-C' }, errors: {}, warnings: {} },
    { rowNo: 4, status: 'invalid', cells: ['Sekuwa', '12.345', 'MOMO-C'], values: { name: 'Sekuwa', code: 'MOMO-C' }, errors: { price: 'price_decimals', code: 'duplicate_in_file' }, warnings: {} },
  ];
  const checked = (extra: Partial<Parameters<typeof ImportDetail>[0]> = {}) => {
    const validate = vi.fn(async (_call: unknown) => ({ ok: true as const, data: { batchId: BATCH } }));
    const problemsFile = vi.fn(async () => ({ fileName: 'menu - problems.csv', csv: 'Row,Problems' }));
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kathmandu">
        <ImportDetail
          detail={{ batch: batch({ entity: 'menu_items', status: 'validated', counts: { rows: 3, skippedEmpty: 0, valid: 2, invalid: 1, warnings: 0, newCategories: 1 } }), columns: ['Item', 'Price', 'Code'], preview: [], mapping: menuMapping, templateId: null, currency: 'NPR', country: 'NP', templates: [] }}
          report={{ filter: 'all', page: 1, pages: 2, total: 60, first: 1, rows: reportRows }}
          timezone="Asia/Kathmandu"
          discard={vi.fn()}
          saveMapping={vi.fn()}
          saveTemplate={vi.fn()}
          validate={validate}
          commit={vi.fn()}
          rollback={vi.fn()}
          problemsFile={problemsFile}
          {...extra}
        />
      </NextIntlClientProvider>,
    );
    return { validate, problemsFile };
  };

  it('offers the check once the mapping is saved, and shows the batch being checked', async () => {
    const validate = vi.fn(async (_call: unknown) => ({ ok: true as const, data: { batchId: BATCH } }));
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kathmandu">
        <ImportDetail
          detail={{ batch: batch(), columns: ['Room', 'Type'], preview: [{ rowNo: 2, cells: ['101', 'DLX'] }], mapping: { room_number: { column: 'Room' }, room_type_code: { column: 'Type' } }, templateId: null, currency: 'NPR', country: 'NP', templates: [] }}
          report={null}
          timezone="Asia/Kathmandu"
          discard={vi.fn()}
          saveMapping={vi.fn()}
          saveTemplate={vi.fn()}
          validate={validate}
          commit={vi.fn()}
          rollback={vi.fn()}
          problemsFile={vi.fn()}
        />
      </NextIntlClientProvider>,
    );

    await page.getByRole('button', { name: 'Check rows' }).click();

    await vi.waitFor(() => expect(validate).toHaveBeenCalledWith({ input: { batchId: BATCH } }));

    expect(refresh).toHaveBeenCalled();
  });

  it('shows the checking state while the worker has the batch', async () => {
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kathmandu">
        <ImportDetail detail={{ batch: batch({ status: 'validating' }), columns: [], preview: [], mapping: null, templateId: null, currency: 'NPR', country: 'NP', templates: [] }} report={null} timezone="Asia/Kathmandu" discard={vi.fn()} saveMapping={vi.fn()} saveTemplate={vi.fn()} validate={vi.fn()} commit={vi.fn()} rollback={vi.fn()} problemsFile={vi.fn()} />
      </NextIntlClientProvider>,
    );

    await expect.element(page.getByRole('status')).toHaveTextContent('Checking every row…');
  });

  it('reports counts, what will be created, and each row\'s problems', async () => {
    checked();

    await expect.element(page.getByRole('heading', { name: 'Check results' })).toBeInTheDocument();
    await expect.element(page.getByText('Ready to import').first()).toBeInTheDocument();
    await expect.element(page.getByText('Importing also creates 1 menu category.')).toBeInTheDocument();
    await expect.element(page.getByRole('link', { name: /Won't be imported/ })).toHaveAttribute('href', `/dashboard/imports/${BATCH}?show=invalid`);
    await expect.element(page.getByRole('link', { name: /All rows/ })).toHaveAttribute('aria-current', 'page');
    await expect.element(page.getByText('Price: Too many decimals for the currency')).toBeInTheDocument();
    await expect.element(page.getByText('Item code: Repeated from an earlier row')).toBeInTheDocument();
    await expect.element(page.getByRole('cell', { name: 'NPR 450.50' })).toBeInTheDocument();
    await expect.element(page.getByText('Rows 1–2 of 60')).toBeInTheDocument();
    await expect.element(page.getByRole('link', { name: 'Next' })).toHaveAttribute('href', `/dashboard/imports/${BATCH}?page=2`);
  });

  it('downloads the problems file and checks again', async () => {
    const { validate, problemsFile } = checked();
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:problems');

    await page.getByRole('button', { name: 'Download problems' }).click();

    await vi.waitFor(() => expect(problemsFile).toHaveBeenCalledWith(BATCH));

    expect(createObjectURL).toHaveBeenCalled();

    await page.getByRole('button', { name: 'Check again' }).click();

    await vi.waitFor(() => expect(validate).toHaveBeenCalledWith({ input: { batchId: BATCH } }));
    createObjectURL.mockRestore();
  });

  it('imports the ready rows from the check results', async () => {
    const commit = vi.fn(async (_call: unknown) => ({ ok: true as const, data: { batchId: BATCH } }));
    checked({ commit });

    await page.getByRole('button', { name: 'Import 2 rows' }).click();

    await vi.waitFor(() => expect(commit).toHaveBeenCalledWith({ input: { batchId: BATCH } }));

    expect(refresh).toHaveBeenCalled();
  });

  it('shows progress while rows import', async () => {
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kathmandu">
        <ImportDetail detail={{ batch: batch({ status: 'committing', counts: { rows: 812, valid: 800, committed: 200, linked: 0, failed: 0 } }), columns: [], preview: [], mapping: null, templateId: null, currency: 'NPR', country: 'NP', templates: [] }} report={null} timezone="Asia/Kathmandu" discard={vi.fn()} saveMapping={vi.fn()} saveTemplate={vi.fn()} validate={vi.fn()} commit={vi.fn()} rollback={vi.fn()} problemsFile={vi.fn()} />
      </NextIntlClientProvider>,
    );

    await expect.element(page.getByRole('status')).toHaveTextContent('Importing rows…');
    await expect.element(page.getByText('200 of 800 rows done')).toBeInTheDocument();
  });

  it('reports what was imported, asks before rolling back, and lists what blocked the last rollback', async () => {
    const rollback = vi.fn(async (_call: unknown) => ({ ok: true as const, data: { batchId: BATCH } }));
    checked({
      rollback,
      detail: {
        batch: batch({
          entity: 'menu_items',
          status: 'committed',
          counts: { rows: 3, valid: 2, invalid: 1, warnings: 0, committed: 2, linked: 0, failed: 0 },
          blockers: [{ kind: 'menu_item', id: 'i1', label: 'Momo', reason: 'item_ordered', rowNo: 2 }],
        }),
        columns: ['Item', 'Price', 'Code'],
        preview: [],
        mapping: menuMapping,
        templateId: null,
        currency: 'NPR',
        country: 'NP',
        templates: [],
      },
      report: { filter: 'all', page: 1, pages: 1, total: 2, first: 1, rows: [{ ...reportRows[0]!, status: 'committed' }, reportRows[1]!] },
    });

    await expect.element(page.getByRole('heading', { name: 'Import results' })).toBeInTheDocument();
    await expect.element(page.getByRole('cell', { name: 'Imported', exact: true })).toBeInTheDocument();
    await expect.element(page.getByRole('cell', { name: 'Not imported' })).toBeInTheDocument();
    await expect.element(page.getByRole('alert')).toHaveTextContent('Not rolled back: 1 record has been used since the import');
    await expect.element(page.getByRole('alert')).toHaveTextContent('On a kitchen order');
    await expect.element(page.getByRole('button', { name: 'Import 2 rows' })).not.toBeInTheDocument();

    await page.getByRole('button', { name: 'Roll back import' }).click();

    await expect.element(page.getByRole('alertdialog')).toHaveTextContent('Remove the 2 records this import created?');
    await expect.element(page.getByRole('button', { name: 'Keep' })).toHaveFocus();

    await page.getByRole('alertdialog').getByRole('button', { name: 'Roll back import' }).click();

    await vi.waitFor(() => expect(rollback).toHaveBeenCalledWith({ input: { batchId: BATCH } }));
  });
});
