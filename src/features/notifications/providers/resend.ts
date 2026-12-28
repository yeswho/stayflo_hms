import type { EmailProvider, Http } from './types';
import { EmailError } from './types';

// Resend (ADR-032): one POST per email, with an `Idempotency-Key` the provider honours for 24 hours.
// https://resend.com/docs/api-reference/emails/send-email

const URL_SEND = 'https://api.resend.com/emails';
const TIMEOUT_MS = 15_000;

export function resend(apiKey: string): EmailProvider {
  return {
    name: 'resend',
    async send(message, http: Http = fetch) {
      let response: Response;
      try {
        response = await http(URL_SEND, {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json', 'Idempotency-Key': message.idempotencyKey.slice(0, 256) },
          body: JSON.stringify({
            from: message.from,
            to: [message.to],
            subject: message.subject,
            html: message.html,
            text: message.text,
            ...(message.replyTo && { reply_to: message.replyTo }),
            ...(message.attachments?.length && { attachments: message.attachments.map(file => ({ filename: file.filename, content: file.contentBase64 })) }),
          }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
          cache: 'no-store',
        });
      } catch (error) {
        throw new EmailError('unavailable', `Resend is unreachable: ${error instanceof Error ? error.message : String(error)}`);
      }
      const data = await response.json().catch(() => null) as { id?: string; message?: string } | null;
      if (response.ok && typeof data?.id === 'string') {
        return { id: data.id };
      }
      if (response.status === 401 || response.status === 403) {
        throw new EmailError('unauthorized', 'Resend refused the API key.', data);
      }
      if (response.status === 429 || response.status >= 500 || response.ok) {
        throw new EmailError('unavailable', `Resend answered ${response.status}.`, data);
      }
      throw new EmailError('rejected', `Resend rejected the email (${response.status}): ${data?.message ?? ''}`.trim(), data);
    },
  };
}
