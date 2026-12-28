import type { EmailProvider } from './types';
import { getLogger } from '@logtape/logtape';

// The default provider (ADR-032): writes who would receive what to the worker's log and sends nothing. For
// development and tests, and for an installation that has no email provider yet.

const logger = getLogger(['worker', 'email']);

export const logEmail: EmailProvider = {
  name: 'log',
  async send(message) {
    logger.info('Email (not sent, EMAIL_PROVIDER=log) to {to}: {subject}', { to: message.to, subject: message.subject });
    return { id: `log_${message.idempotencyKey}`.slice(0, 200) };
  },
};
