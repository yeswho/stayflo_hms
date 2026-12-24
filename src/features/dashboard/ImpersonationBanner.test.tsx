import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { ImpersonationBanner } from './ImpersonationBanner';
import '@/styles/global.css';

const h = vi.hoisted(() => ({ signOut: vi.fn(async () => {}) }));
vi.mock('@clerk/nextjs', () => ({ useClerk: () => ({ signOut: h.signOut }) }));

describe('impersonation banner', () => {
  it('names the account, says what is blocked and ends the session', async () => {
    await render(<NextIntlClientProvider locale="en" messages={messages}><ImpersonationBanner userName="Bikash Rai" /></NextIntlClientProvider>);

    const banner = page.getByRole('region', { name: 'Support session' });

    await expect.element(banner.getByText('StayFlo support is signed in as Bikash Rai.')).toBeVisible();
    await expect.element(banner.getByText(/night audit and staff changes are blocked/)).toBeVisible();

    await banner.getByRole('button', { name: 'End session' }).click();

    expect(h.signOut).toHaveBeenCalledWith({ redirectUrl: '/' });
  });
});
