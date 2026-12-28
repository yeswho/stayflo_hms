import { describe, expect, it, vi } from 'vitest';
import { resend } from './resend';
import { EmailError } from './types';

// The Resend adapter (ADR-032): one POST with the idempotency key, the answer's id, and each failure sorted
// into retry (unavailable) or give up (unauthorized, rejected).

const message = { to: 'guest@example.com', from: 'StayFlo <bookings@stayflo.test>', replyTo: 'desk@hotel.example', subject: 'Hi', html: '<p>Hi</p>', text: 'Hi', idempotencyKey: 'org_a:booking_confirmed:r:confirmed' };
const answer = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe('Resend', () => {
  it('sends with the key and the reply-to, and returns the message id', async () => {
    const http = answer(200, { id: 'em_1' });

    expect(await resend('re_test').send(message, http as never)).toEqual({ id: 'em_1' });

    const [url, init] = http.mock.calls[0] as unknown as [string, RequestInit];

    expect(url).toBe('https://api.resend.com/emails');
    expect(init.headers).toMatchObject({ 'Authorization': 'Bearer re_test', 'Idempotency-Key': message.idempotencyKey });
    expect(JSON.parse(init.body as string)).toMatchObject({ to: ['guest@example.com'], reply_to: 'desk@hotel.example', subject: 'Hi' });
  });

  it.each([
    [401, 'unauthorized'],
    [422, 'rejected'],
    [429, 'unavailable'],
    [503, 'unavailable'],
  ])('answers %i as %s', async (status, reason) => {
    const error = await resend('re_test').send(message, answer(status, { message: 'no' }) as never).catch(e => e);

    expect(error).toBeInstanceOf(EmailError);
    expect(error.reason).toBe(reason);
  });

  it('treats an unreachable API as unavailable', async () => {
    const error = await resend('re_test').send(message, vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as never).catch(e => e);

    expect(error).toMatchObject({ reason: 'unavailable' });
  });
});
