import type { JobHandler } from '@/server/jobs';
import type { TopicPayload } from '@/server/topics';
import { and, eq, isNotNull } from 'drizzle-orm';
import { bookingEmailIn } from '@/features/booking';
import { depositReminderIn, markDepositsReminded } from '@/features/reservations';
import { loadWorkerEnv } from '@/libs/WorkerEnv';
import en from '@/locales/en.json';
import ne from '@/locales/ne.json';
import { orgMember, property, propertyMember } from '@/models/Schema';
import { formatMoney } from '@/utils/money';
import { formatAd } from '@/utils/nepali-date';
import { renderBookingEmail, renderStaffAlert } from './emails/render';
import { emailProvider, emailSender } from './providers';
import { EmailError } from './providers/types';
import { emailLog } from './schema';
import 'server-only';

// Sending email (Unit 10.3, ADR-032), tenant jobs. Each email has a key; a key already in `email_log` is
// never sent again, and the provider gets the same key, so a send that succeeded before our record was
// lost arrives once. An unreachable provider throws (BullMQ retries); a refused one is recorded on the job.

type Scope = { orgId: string; propertyId: string };

type OutgoingEmail = {
  dedupeKey: string;
  kind: string;
  to: string;
  replyTo?: string | null;
  language: 'en' | 'ne';
  reservationId?: string;
  subject: string;
  html: string;
  text: string;
  attachments?: Array<{ filename: string; contentBase64: string }>;
};

async function sent(tx: Parameters<JobHandler>[0]['tx'], scope: Scope, dedupeKey: string) {
  const [row] = await tx.select({ id: emailLog.id }).from(emailLog).where(and(eq(emailLog.orgId, scope.orgId), eq(emailLog.dedupeKey, dedupeKey)));
  return row !== undefined;
}

async function deliver(
  tx: Parameters<JobHandler>[0]['tx'],
  scope: Scope,
  email: OutgoingEmail,
) {
  const provider = emailProvider();
  try {
    const result = await provider.send({
      to: email.to,
      from: emailSender(),
      replyTo: email.replyTo ?? undefined,
      subject: email.subject,
      html: email.html,
      text: email.text,
      idempotencyKey: `${scope.orgId}:${email.dedupeKey}`,
      attachments: email.attachments,
    });
    await tx.insert(emailLog).values({
      orgId: scope.orgId,
      propertyId: scope.propertyId,
      dedupeKey: email.dedupeKey,
      kind: email.kind,
      recipient: email.to,
      language: email.language,
      reservationId: email.reservationId ?? null,
      provider: provider.name,
      providerMessageId: result.id,
    }).onConflictDoNothing();
    return { sent: true as const, provider: provider.name, id: result.id };
  } catch (error) {
    if (error instanceof EmailError && error.reason !== 'unavailable') {
      return { sent: false as const, refused: error.reason };
    }
    throw error;
  }
}

/** `notification.email`: a guest's email about their website booking, in the language they booked in. */
export const sendBookingEmail: JobHandler<TopicPayload<'notification.email'>> = async ({ tx, orgId, payload }) => {
  const scope = { orgId: orgId!, propertyId: payload.propertyId };
  const dedupeKey = `${payload.kind}:${payload.reservationId}:${payload.event}`;
  if (await sent(tx, scope, dedupeKey)) {
    return { skipped: 'already_sent' };
  }
  const data = await bookingEmailIn(tx, scope, payload.reservationId, loadWorkerEnv().SITE_DOMAIN);
  if (!data?.booking.email) {
    return { skipped: 'no_email' };
  }
  // A confirmation overtaken by a cancellation isn't worth sending: the cancellation follows
  if (payload.kind !== 'booking_cancelled' && !['confirmed', 'checked_in'].includes(data.booking.status)) {
    return { skipped: data.booking.status };
  }
  const messages = data.booking.language === 'ne' ? ne.BookingEmail : en.BookingEmail;
  const rendered = renderBookingEmail(payload.kind, data, messages);
  return deliver(tx, scope, { dedupeKey, kind: payload.kind, to: data.booking.email, replyTo: data.hotel.email, language: data.booking.language, reservationId: payload.reservationId, ...rendered });
};

/**
 * `notification` (Unit 9.5, delivered from Unit 10.3): emails each general manager of the property who has an
 * email address, once per notification and person.
 */
export const notify: JobHandler<TopicPayload<'notification'>> = async ({ tx, orgId, payload }) => {
  const scope = { orgId: orgId!, propertyId: payload.propertyId };
  const [hotel] = await tx.select({ name: property.name }).from(property).where(and(eq(property.orgId, scope.orgId), eq(property.id, scope.propertyId)));
  const managers = await tx
    .select({ userId: propertyMember.userId, email: orgMember.email })
    .from(propertyMember)
    .innerJoin(orgMember, and(eq(orgMember.orgId, propertyMember.orgId), eq(orgMember.userId, propertyMember.userId)))
    .where(and(eq(propertyMember.orgId, scope.orgId), eq(propertyMember.propertyId, scope.propertyId), eq(propertyMember.role, 'general_manager'), eq(orgMember.status, 'active'), isNotNull(orgMember.email)));
  const rendered = renderStaffAlert(payload.kind, { hotel: hotel?.name ?? '', since: payload.since, detail: payload.detail ? Object.fromEntries(Object.entries(payload.detail)) : undefined }, en.StaffAlertEmail);
  const results = [];
  for (const manager of managers) {
    const dedupeKey = `notification:${payload.kind}:${payload.refId}:${payload.since}:${manager.userId}`;
    if (await sent(tx, scope, dedupeKey)) {
      continue;
    }
    results.push(await deliver(tx, scope, { dedupeKey, kind: 'staff_alert', to: manager.email!, language: 'en', ...rendered }));
  }
  return { kind: payload.kind, audience: payload.audience, recipients: managers.length, sent: results.filter(r => r.sent).length };
};

/**
 * Sends one email another feature's job built (a city ledger statement, Unit 11.3), once per dedupe key:
 * a key already sent is skipped. Refused by the provider: `{ sent: false }`; unreachable: throws (retried).
 */
export async function sendEmailOnce(tx: Parameters<JobHandler>[0]['tx'], scope: Scope, email: OutgoingEmail) {
  if (await sent(tx, scope, email.dedupeKey)) {
    return { sent: false as const, skipped: 'already_sent' as const };
  }
  return deliver(tx, scope, email);
}

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[c]!);

/**
 * `group_block.remind` (Unit 12.1): emails a group's contact the deposits falling due and not yet paid, in
 * English (the block has no language of its own), once per set of deposits. Deposits paid meanwhile are only
 * marked, so the hourly sweep stops picking them.
 */
export const sendGroupDepositReminder: JobHandler<TopicPayload<'group_block.remind'>> = async ({ tx, orgId, payload }) => {
  const scope = { orgId: orgId!, propertyId: payload.propertyId };
  const data = await depositReminderIn(tx, scope, payload.blockId);
  if (!data) {
    return { skipped: 'no_email' };
  }
  let result: unknown = { skipped: 'paid' };
  if (data.due.length > 0) {
    const t = en.GroupDepositEmail;
    const fill = (text: string, values: Record<string, string>) => Object.entries(values).reduce((out, [key, value]) => out.replaceAll(`{${key}}`, value), text);
    const lines = data.due.map(d => fill(d.label ? t.line_labelled : t.line, { amount: formatMoney(d.owedMinor, data.currency, 'en'), date: formatAd(d.dueDate, 'en'), label: d.label ?? '' }));
    const intro = fill(t.intro, { group: data.group, hotel: data.hotel });
    const greeting = data.contactName ? fill(t.greeting, { name: data.contactName }) : t.greeting_plain;
    result = await sendEmailOnce(tx, scope, {
      dedupeKey: `deposit_reminder:${payload.blockId}:${data.due.map(d => d.id).sort().join(',')}`,
      kind: 'deposit_reminder',
      to: data.to,
      language: 'en',
      subject: fill(t.subject, { group: data.group, hotel: data.hotel }),
      html: [`<p>${escapeHtml(greeting)}</p>`, `<p>${escapeHtml(intro)}</p>`, `<ul>${lines.map(l => `<li>${escapeHtml(l)}</li>`).join('')}</ul>`, `<p>${escapeHtml(t.outro)}</p>`].join(''),
      text: [greeting, intro, ...lines.map(l => `- ${l}`), t.outro].join('\n\n'),
    });
  }
  await markDepositsReminded(tx, scope, data.handled);
  return result;
};
