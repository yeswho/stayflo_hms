import type { ReportsView } from '../queries';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { REPORT_SPEC, REPORTS } from '../model';
import { Reports } from './Reports';
import '@/styles/global.css';

const refresh = vi.fn();
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => ({ refresh }),
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

const property = { propertySlug: 'pokhara', propertyId: '00000000-0000-4000-8000-000000000099' };
const EXPORT = '00000000-0000-4000-8000-0000000000e1';
const view = (extra: Partial<ReportsView> = {}): ReportsView => ({
  canExport: true,
  table: {
    report: 'payments',
    from: '2026-12-01',
    to: '2026-12-07',
    columns: REPORT_SPEC.payments.columns,
    rows: [
      { method: 'cash', payments: 12, received: '4820000', refunds: 1, refunded: '50000', net: '4770000' },
      { method: 'khalti', payments: 3, received: '930000', refunds: 0, refunded: '0', net: '930000' },
    ],
    totals: { payments: 15, received: '5750000', refunds: 1, refunded: '50000', net: '5700000' },
    truncated: false,
  },
  exports: [
    { id: EXPORT, report: 'revenue', from: '2026-12-07', to: '2026-12-07', format: 'xlsx', status: 'succeeded', rowCount: 6, requestedBy: null, createdAt: '2026-12-07T20:20:00Z' },
    { id: '00000000-0000-4000-8000-0000000000e2', report: 'tax', from: '2026-12-01', to: '2026-12-07', format: 'csv', status: 'pending', rowCount: null, requestedBy: 'Sita Rai', createdAt: '2026-12-08T04:00:00Z' },
  ],
  ...extra,
});
const wrap = (node: React.ReactNode) => <NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>;
const props = { rangeError: null, businessDate: '2026-12-08', currency: 'NPR', property, reports: REPORTS.filter(report => !REPORT_SPEC[report].market) };

describe('Reports (Unit 4.11)', () => {
  it('shows the report with translated values, totals, and links to the other reports', async () => {
    await render(wrap(<Reports {...props} data={view()} exportReport={vi.fn()} downloadExport={vi.fn()} />));

    await expect.element(page.getByRole('heading', { name: 'Payments by method' })).toBeVisible();
    await expect.element(page.getByRole('link', { name: 'Payments by method' })).toHaveAttribute('aria-current', 'page');
    await expect.element(page.getByRole('link', { name: 'Tax summary' })).toHaveAttribute('href', '/dashboard/pokhara/reports?report=tax&from=2026-12-01&to=2026-12-07');
    await expect.element(page.getByRole('region', { name: 'Payments by method' }).getByText('1 Dec 2026 – 7 Dec 2026', { exact: true }).first()).toBeVisible();

    const table = page.getByRole('table', { name: 'Payments by method, 1 Dec 2026 – 7 Dec 2026' });

    await expect.element(table.getByRole('row').nth(1)).toHaveTextContent('Cash1248,200.001500.0047,700.00');
    await expect.element(table.getByRole('row').last()).toHaveTextContent('Total1557,500.001500.0057,000.00');
    await expect.element(page.getByLabelText('From')).toHaveValue('2026-12-01');
  });

  it('queues an export in the user\'s language, and downloads a finished one', async () => {
    const exportReport = vi.fn().mockResolvedValue({ ok: true, data: { exportId: EXPORT } });
    const downloadExport = vi.fn().mockResolvedValue({ ok: false, error: { code: 'CONFLICT', message: 'x' } });
    await render(wrap(<Reports {...props} data={view()} exportReport={exportReport} downloadExport={downloadExport} />));

    await page.getByRole('button', { name: 'Export Excel' }).click();

    expect(exportReport).toHaveBeenCalledWith(expect.objectContaining({ ...property, input: { report: 'payments', from: '2026-12-01', to: '2026-12-07', format: 'xlsx', locale: 'en' } }));
    await expect.element(page.getByText('Export queued. It appears under Exports when it\'s ready.')).toBeVisible();
    await expect.element(page.getByText('Excel · Night audit · 6 rows')).toBeVisible();
    await expect.element(page.getByText('Preparing')).toBeVisible();

    await page.getByRole('button', { name: 'Download Daily revenue, 7 Dec 2026' }).click();

    expect(downloadExport).toHaveBeenCalledWith(expect.objectContaining({ input: { exportId: EXPORT } }));
    await expect.element(page.getByRole('alert')).toHaveTextContent('The download link didn\'t work. Try again.');
  });

  it('refreshes while an export is being prepared', async () => {
    refresh.mockClear();
    await render(wrap(<Reports {...props} data={view()} exportReport={vi.fn()} downloadExport={vi.fn()} pollMs={50} />));

    await expect.poll(() => refresh.mock.calls.length).toBeGreaterThan(1);
  });

  it('says why exports are off, and when a day has no figures yet', async () => {
    const table = { report: 'occupancy' as const, from: '2026-12-08', to: '2026-12-08', columns: REPORT_SPEC.occupancy.columns, rows: [], totals: null, truncated: false };
    await render(wrap(<Reports {...props} rangeError="too_long" data={view({ canExport: false, table, exports: [] })} exportReport={vi.fn()} downloadExport={vi.fn()} />));

    await expect.element(page.getByRole('button', { name: 'Export CSV' })).toBeDisabled();
    await expect.element(page.getByText('File storage isn\'t set up, so reports can\'t be exported yet.')).toBeVisible();
    await expect.element(page.getByRole('alert')).toHaveTextContent('Choose a range of a year or less.');
    await expect.element(page.getByText('No audited day in this range yet.')).toBeVisible();
    await expect.element(page.getByText('No exports yet. Export a report to get a file you can download.')).toBeVisible();
  });

  it('asks for one date on an as-of report', async () => {
    const table = { report: 'in_house' as const, from: '2026-12-07', to: '2026-12-07', columns: REPORT_SPEC.in_house.columns, rows: [{ room: '101', guest: 'Asha Gurung', booked_by: 'Himalaya Treks', source: 'phone', plan: 'BAR · CP', rate: '500000', arrival: '2026-12-06', departure: '2026-12-08', days_left: 1, balance: '371500', confirmation: 'R-1', guests: 2 }], totals: { rate: '500000', balance: '371500', guests: 2 }, truncated: false };
    await render(wrap(<Reports {...props} data={view({ table })} exportReport={vi.fn()} downloadExport={vi.fn()} />));

    await expect.element(page.getByLabelText('As of')).toHaveValue('2026-12-07');
    await expect.element(page.getByLabelText('From')).not.toBeInTheDocument();
    // Room, guest, who booked it, source, plan, the night's rate, stay, days to check-out, balance due
    await expect.element(page.getByRole('row').nth(1)).toHaveTextContent('101Asha GurungHimalaya TreksPhoneBAR · CP5,000.006 Dec 20268 Dec 202613,715.00R-12');
  });
});
