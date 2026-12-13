import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { ClerkSyncButton } from './ClerkSyncButton';

const refresh = vi.fn();
vi.mock('@/libs/I18nNavigation', () => ({ useRouter: () => ({ refresh }) }));

const renderButton = (sync: Parameters<typeof ClerkSyncButton>[0]['sync']) => render(
  <NextIntlClientProvider locale="en" messages={messages}>
    <ClerkSyncButton sync={sync} />
  </NextIntlClientProvider>,
);

describe('ClerkSyncButton', () => {
  it('syncs, says what changed and refreshes the page', async () => {
    const sync = vi.fn().mockResolvedValue({ ok: true, data: { added: 2, updated: 0, removed: 1, unchanged: 0 } });
    await renderButton(sync);

    await page.getByRole('button', { name: 'Sync from Clerk' }).click();

    await expect.element(page.getByText('Members synced from Clerk: 2 added, 0 updated, 1 removed.')).toBeVisible();
    expect(sync).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalled();
  });

  it('says when nothing changed, and explains a Clerk outage', async () => {
    const sync = vi.fn()
      .mockResolvedValueOnce({ ok: true, data: { added: 0, updated: 0, removed: 0, unchanged: 3 } })
      .mockResolvedValueOnce({ ok: false, error: { code: 'CONFLICT', message: 'x', fieldErrors: { clerk: ['unreachable'] } } });
    await renderButton(sync);

    await page.getByRole('button', { name: 'Sync from Clerk' }).click();

    await expect.element(page.getByText('Members are already up to date with Clerk.')).toBeVisible();

    await page.getByRole('button', { name: 'Sync from Clerk' }).click();

    await expect.element(page.getByRole('alert')).toHaveTextContent('Couldn\'t reach Clerk. Try again in a moment.');
  });
});
