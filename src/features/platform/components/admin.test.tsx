import type { AdminOverview as Overview } from '../adminQueries';
import type { StorageSettingsView, StorageTargetView } from '../storageModel';
import type { StorageActions } from './StorageSettings';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page, userEvent } from 'vitest/browser';
import messages from '@/locales/en.json';
import { AdminOverview } from './AdminOverview';
import { StorageSettings } from './StorageSettings';
import '@/styles/global.css';

const refresh = vi.fn();
vi.mock('@/libs/I18nNavigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh }),
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));

const wrap = (node: React.ReactNode) => render(<NextIntlClientProvider locale="en" messages={messages}>{node}</NextIntlClientProvider>);

const target = (extra: Partial<StorageTargetView> = {}): StorageTargetView => ({
  id: 'b2-main',
  label: 'Backblaze main',
  provider: 'backblaze',
  endpoint: 'https://s3.us-west-004.backblazeb2.com',
  region: 'us-west-004',
  bucket: 'stayflo-files',
  accessKeyId: '004keyid',
  active: false,
  secretReadable: true,
  lastTest: null,
  files: 0,
  updatedAt: '2026-12-13T04:00:00.000Z',
  ...extra,
});

const view = (targets: StorageTargetView[]): StorageSettingsView => ({
  targets,
  env: { configured: true, endpoint: 'http://127.0.0.1:9000', bucket: 'legacy', files: 12 },
  keyring: true,
  origin: 'https://app.test',
});

function actions(): StorageActions {
  return {
    save: vi.fn(async () => ({ ok: true as const, data: { id: 'b2-main' } })),
    test: vi.fn(async () => ({ ok: true as const, data: { ok: false, steps: [{ step: 'put' as const, ok: true, error: null }, { step: 'presigned_put' as const, ok: false, error: 'Unsupported header x-amz-checksum-crc32' }] } })),
    activate: vi.fn(async () => ({ ok: true as const, data: { active: 'b2-main' } })),
    cors: vi.fn(async () => ({ ok: true as const, data: {} })),
    remove: vi.fn(async () => ({ ok: true as const, data: {} })),
  };
}

describe('storage settings', () => {
  afterEach(() => {
    refresh.mockClear();
  });

  it('adds a Backblaze target with the region taken from the endpoint', async () => {
    const act = actions();
    await wrap(<StorageSettings view={view([])} actions={act} />);

    await page.getByRole('button', { name: 'Add target' }).click();

    await expect.element(page.getByLabelText('keyID')).toBeVisible();

    await page.getByLabelText('Id', { exact: true }).fill('b2-main');
    await page.getByLabelText('Name', { exact: true }).fill('Backblaze main');
    await page.getByLabelText('Endpoint').fill('https://s3.eu-central-003.backblazeb2.com');

    await expect.element(page.getByText('Region eu-central-003, taken from the endpoint.')).toBeVisible();

    await page.getByLabelText('Bucket name').fill('stayflo-files');
    await page.getByLabelText('keyID').fill('003key');
    await page.getByLabelText('applicationKey').fill('secret');
    await page.getByRole('button', { name: 'Add target' }).last().click();

    await expect.poll(() => (act.save as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1);
    expect((act.save as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toMatchObject({ input: { create: true, provider: 'backblaze', bucket: 'stayflo-files', secretAccessKey: 'secret' } });
    await expect.element(page.getByText('Backblaze main was saved. Test the connection before using it.')).toBeVisible();
  });

  it('shows the failing probe step, and only lets a tested target be used', async () => {
    const act = actions();
    await wrap(<StorageSettings view={view([target()])} actions={act} />);

    await expect.element(page.getByRole('button', { name: 'Use for new files' }).first()).toBeDisabled();

    await page.getByRole('button', { name: 'Test' }).click();

    await expect.element(page.getByText('Backblaze main failed the connection test.', { exact: false })).toBeVisible();
    await expect.element(page.getByRole('list', { name: 'Connection test steps' })).toHaveTextContent('Unsupported header x-amz-checksum-crc32');
  });

  it('hides changes from support', async () => {
    await wrap(<StorageSettings view={view([target({ active: true, lastTest: { at: '2026-12-13T04:00:00.000Z', ok: true, error: null } })])} actions={null} />);

    await expect.element(page.getByText('Active').first()).toBeVisible();
    expect(page.getByRole('button', { name: 'Add target' }).elements()).toHaveLength(0);
    expect(page.getByRole('button', { name: 'Test' }).elements()).toHaveLength(0);
  });

  it('confirms before deleting', async () => {
    const act = actions();
    await wrap(<StorageSettings view={view([target()])} actions={act} />);

    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await userEvent.click(page.getByRole('button', { name: 'Delete for good' }));

    await expect.poll(() => (act.remove as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1);
  });
});

describe('admin overview', () => {
  it('lists what needs attention and the drifting business dates', async () => {
    const overview: Overview = {
      generatedAt: '2026-12-13T04:15:00.000Z',
      counts: { organizations: 3, suspended: 1, properties: 5, members: 21, inHouse: 14 },
      storage: { active: null, env: false, ready: null },
      redis: { ok: false, endpoint: '127.0.0.1:6379/0', error: 'ECONNREFUSED' },
      workers: 0,
      outbox: { pending: 0, due: 0, waiting: 0, failing: 0, oldestDueSeconds: null, nextAvailableAt: null, dispatchedLastHour: 0, p95LagSeconds: null, lastRelayError: null },
      deadJobs: 0,
      keyring: true,
      clerkWebhook: true,
      lastMirrorAt: null,
      dates: [{ orgId: 'org_a', orgName: 'Himalaya Hotels', propertyName: 'Kathmandu', slug: 'ktm', businessDate: '2026-12-15', today: '2026-12-13', days: 2 }],
      channels: {
        failing: [{ orgId: 'org_a', orgName: 'Himalaya Hotels', propertyId: 'p', propertyName: 'Pokhara', propertySlug: 'pkr', connectionId: 'c', provider: 'channex', lastError: 'unauthorized', since: '2026-12-13T03:45:00.000Z' }],
        waiting: [],
      },
    };
    await wrap(<AdminOverview overview={overview} />);

    await expect.element(page.getByText('No file storage is set up.')).toBeVisible();
    await expect.element(page.getByText('Redis at 127.0.0.1:6379/0 doesn\'t answer.')).toBeVisible();
    await expect.element(page.getByText('2 days ahead')).toBeVisible();
    await expect.element(page.getByText('1 OTA channel has been failing for over 15 minutes.')).toBeVisible();
    await expect.element(page.getByRole('row', { name: /Pokhara/ })).toHaveTextContent('PokharaHimalaya HotelsChannex failingThe API key was refused.30 min ago');
    await expect.element(page.getByRole('link', { name: 'Open' }).first()).toHaveAttribute('href', '/admin/settings/storage');
  });
});
