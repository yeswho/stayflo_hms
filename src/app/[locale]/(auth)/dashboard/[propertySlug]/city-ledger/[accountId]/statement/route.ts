import type { StatementDocumentLabels } from '@/features/city-ledger/document';
import { getMessages } from 'next-intl/server';
import * as z from 'zod';
import { statementDocumentHtml } from '@/features/city-ledger/document';
import { getStatementDocument } from '@/features/city-ledger/queries';
import { DomainError } from '@/server/errors';
import { can } from '@/server/rbac';
import { requireTenant } from '@/server/tenant';

// The print view of a company account's statement as of today's business date (Unit 11.3): the same
// self-contained document the worker prints to PDF for the email, in the staff member's language.

type Params = { params: Promise<{ locale: string; propertySlug: string; accountId: string }> };

const notFound = () => new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

export async function GET(_request: Request, { params }: Params) {
  const { locale, propertySlug, accountId } = await params;
  if (!z.uuid().safeParse(accountId).success) {
    return notFound();
  }
  let ctx;
  try {
    ctx = await requireTenant(propertySlug);
  } catch (error) {
    if (error instanceof DomainError) {
      return notFound();
    }
    throw error;
  }
  if (!can(ctx, 'city_ledger.read')) {
    return notFound();
  }
  const doc = await getStatementDocument(ctx, accountId);
  if (!doc) {
    return notFound();
  }
  const language = locale === 'ne' ? 'ne' : 'en';
  const messages = await getMessages({ locale: language });
  const html = statementDocumentHtml(doc.data, messages.StatementDocument as StatementDocumentLabels, language, doc.branding);
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      // A company's debts: never cached by a browser or proxy
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}
