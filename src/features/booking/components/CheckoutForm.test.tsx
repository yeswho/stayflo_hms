import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import messages from '@/locales/en.json';
import { CheckoutForm } from './CheckoutForm';
import '@/styles/global.css';

// The website's checkout form (Unit 10.3): each field says what is wrong before anything is sent, one press
// books once (the same key on a retry), and the answer sends the guest on, or explains a sold-out room.

const STAY = { roomTypeId: '00000000-0000-4000-8000-0000000000d1', ratePlanId: '00000000-0000-4000-8000-0000000000e1', arrival: '2027-01-05', departure: '2027-01-07', adults: 2, children: 0 };

const show = (book: ReturnType<typeof vi.fn>, navigate = vi.fn(), payment: ('khalti' | 'hotel')[] = ['khalti', 'hotel']) => {
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="Asia/Kathmandu">
      <div data-site-template="classic" style={{ ['--site-accent' as string]: '#1f1b16' }}>
        <CheckoutForm site="fewa" language="en" stay={STAY} payment={payment} total="NPR 10,000.00" book={book as never} navigate={navigate} />
      </div>
    </NextIntlClientProvider>,
  );
  return navigate;
};

const fill = async () => {
  await page.getByLabelText('First name').fill('Asha');
  await page.getByLabelText('Last name').fill('Gurung');
  await page.getByLabelText('Email').fill('asha@example.com');
  await page.getByLabelText('Phone').fill('9800000000');
};

describe('CheckoutForm', () => {
  it('names each missing field and sends nothing', async () => {
    const book = vi.fn();
    show(book);
    await page.getByRole('button', { name: 'Confirm booking' }).click();

    await expect.element(page.getByText('Fill this in.').first()).toBeVisible();
    await expect.element(page.getByText('Choose how to pay.')).toBeVisible();
    await expect.element(page.getByText('Accept the price and the policy to book.')).toBeVisible();
    await expect.element(page.getByLabelText('First name')).toHaveFocus();
    expect(book).not.toHaveBeenCalled();
  });

  it('books with the details and goes where the server says', async () => {
    const book = vi.fn().mockResolvedValue({ ok: true, data: { confirmationNo: 'FL-1', next: 'https://pay.example/x' } });
    const navigate = show(book);
    await fill();
    await page.getByRole('radio', { name: /Khalti/ }).click();
    await page.getByRole('checkbox').click();
    await page.getByRole('button', { name: 'Book and pay NPR 10,000.00' }).click();
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith('https://pay.example/x'));

    expect(book.mock.calls[0]![0]).toMatchObject({
      token: 'fewa',
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
      input: { stay: STAY, firstName: 'Asha', email: 'asha@example.com', payment: 'khalti', language: 'en', accept: true },
    });
  });

  it('explains a room sold out meanwhile, and books afresh on the next press', async () => {
    const book = vi.fn().mockResolvedValue({ ok: false, error: { code: 'NO_AVAILABILITY', message: 'x', fieldErrors: { roomTypeId: ['sold_out'] } } });
    show(book, vi.fn(), ['hotel']);
    await fill();
    await page.getByRole('checkbox').click();
    await page.getByRole('button', { name: 'Confirm booking' }).click();

    await expect.element(page.getByText(/Someone booked the last room/)).toBeVisible();

    await page.getByRole('button', { name: 'Confirm booking' }).click();
    await vi.waitFor(() => expect(book).toHaveBeenCalledTimes(2));

    expect(book.mock.calls[0]![0].idempotencyKey).not.toBe(book.mock.calls[1]![0].idempotencyKey);
  });
});
