import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { Buffer } from 'node:buffer';
import { htmlToPdf } from '@/features/invoicing';
import { sendEmailOnce } from '@/features/notifications';
import messages from '@/locales/en.json';
import { statementDocumentHtml } from './document';
import { loadStatement } from './service/statement';
import 'server-only';

// `city_ledger.statement` (tenant, `exports` queue; Unit 11.3): prints a company account's statement as of
// a date to PDF and emails it to the account's statement address, in English (it goes to a company's
// accounts team). Once per request: the send is deduplicated on the request id.

type Deps = { renderPdf: (html: string) => Promise<Uint8Array> };

export async function sendStatementEmail(
  tx: Parameters<JobHandler>[0]['tx'],
  scope: { orgId: string; propertyId: string },
  payload: TopicPayload<'city_ledger.statement'>,
  deps: Deps,
) {
  const loaded = await loadStatement(tx, scope, payload.companyAccountId, payload.asOf);
  if (!loaded) {
    return { skipped: 'missing' };
  }
  if (!loaded.email) {
    return { skipped: 'no_email' };
  }
  const t = messages.StatementEmail;
  const fill = (text: string) => text.replace('{hotel}', loaded.data.seller.name).replace('{account}', loaded.data.account.name).replace('{date}', payload.asOf);
  const html = statementDocumentHtml(loaded.data, messages.StatementDocument, 'en', loaded.branding);
  const pdf = await deps.renderPdf(html);
  const body = fill(t.body);
  return sendEmailOnce(tx, scope, {
    dedupeKey: `statement:${payload.companyAccountId}:${payload.requestId}`,
    kind: 'statement',
    to: loaded.email,
    language: 'en',
    subject: fill(t.subject),
    html: `<p>${body.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[c]!)}</p>`,
    text: body,
    attachments: [{ filename: `statement-${payload.asOf}.pdf`, contentBase64: Buffer.from(pdf).toString('base64') }],
  });
}

export const cityLedgerStatement: JobHandler<TopicPayload<'city_ledger.statement'>> = async ({ tx, orgId, payload }) =>
  sendStatementEmail(tx, { orgId: orgId!, propertyId: payload.propertyId }, payload, { renderPdf: htmlToPdf });
