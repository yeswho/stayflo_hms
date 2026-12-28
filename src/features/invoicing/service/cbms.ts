import type { CbmsClient } from '../cbms/client';
import type { CbmsLogin, CbmsOutcome } from '../cbms/payload';
import type { RetryCbmsData, SaveCbmsLoginData } from '../model';
import type { CbmsReason } from '../schema';
import type { Keyring } from '@/libs/KeyringEnv';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { and, eq, ne, sql } from 'drizzle-orm';
import { loadKeyring } from '@/libs/KeyringEnv';
import { property, propertySecret } from '@/models/Schema';
import { recordSystemAudit } from '@/server/audit';
import { DomainError } from '@/server/errors';
import { emit } from '@/server/outbox';
import { decryptSecret, encryptSecret } from '@/server/secrets';
import { marketOf } from '@/utils/markets';
import { CbmsUnreachable } from '../cbms/client';
import { CBMS_MAX_ATTEMPTS, cbmsOutcome, cbmsRequest, cbmsRetryDelayMs, replyCode } from '../cbms/payload';
import { cbmsSync, invoice } from '../schema';
import { invoiceNumber } from './invoices';
import 'server-only';

// IRD CBMS real-time sync (Unit 11.1, ADR-034). Each Nepal invoice and credit note gets a `cbms_sync` row in
// the transaction that issues it, and an outbox job that posts it. A job:
// - stops when the row is synced or failed, or when its `seq` isn't the row's (staff started a new chain);
// - waits while a credit note's invoice is still pending;
// - needs the property's CBMS login (`property_secret` `cbms.credentials`) and the seller's PAN;
// - posts, then: synced; failed (a person must act); or another attempt, delayed, until CBMS_MAX_ATTEMPTS.
// Saving the login or "send again" starts a new chain for every document not yet synced, marked not real-time.

type Audit = (entry: AuditEntry) => Promise<void>;
type Scope = { orgId: string; propertyId: string };

const SECRET = 'cbms.credentials';
const secretContext = (scope: Scope) => `${scope.propertyId}/${SECRET}`;

const isNepal = (country: string) => marketOf(country) === 'NP';

/**
 * Called by issueInvoice and issueCreditNote in their transaction: a Nepal document gets its sync row and
 * the job that posts it. Other markets have no CBMS.
 */
export async function queueCbms(tx: DbExecutor, ctx: Scope & { country: string }, invoiceId: string, series: 'invoice' | 'credit_note') {
  if (!isNepal(ctx.country)) {
    return;
  }
  await tx.insert(cbmsSync).values({ orgId: ctx.orgId, propertyId: ctx.propertyId, invoiceId });
  await emit(tx, series === 'invoice' ? 'invoice.issued' : 'credit_note.issued', { propertyId: ctx.propertyId, invoiceId }, { dedupeKey: `cbms:${invoiceId}:1:0` });
}

/** The stored login, or null when none is saved or it can't be decrypted here (no ENCRYPTION_KEY). */
async function loadLogin(tx: DbExecutor, scope: Scope, keyring: Keyring | null): Promise<CbmsLogin | null> {
  const [secret] = await tx
    .select({ ciphertext: propertySecret.ciphertext, keyVersion: propertySecret.keyVersion })
    .from(propertySecret)
    .where(and(eq(propertySecret.orgId, scope.orgId), eq(propertySecret.propertyId, scope.propertyId), eq(propertySecret.name, SECRET)));
  if (!secret || !keyring) {
    return null;
  }
  return JSON.parse(decryptSecret(keyring, secretContext(scope), secret)) as CbmsLogin;
}

export type CbmsDeps = { client: CbmsClient; keyring: Keyring | null; now: Date };

/** One attempt at posting a document (the `invoice.issued`, `credit_note.issued` and `cbms.sync` jobs). */
export async function runCbmsSync(tx: DbExecutor, scope: Scope, job: { invoiceId: string; seq: number }, deps: CbmsDeps) {
  const [row] = await tx
    .select()
    .from(cbmsSync)
    .where(and(eq(cbmsSync.orgId, scope.orgId), eq(cbmsSync.propertyId, scope.propertyId), eq(cbmsSync.invoiceId, job.invoiceId)))
    .for('update');
  if (!row) {
    return { status: 'missing' as const };
  }
  if (row.status !== 'pending' || row.seq !== job.seq) {
    return { status: 'stale' as const, current: row.status };
  }
  const [doc] = await tx.select().from(invoice).where(eq(invoice.id, job.invoiceId));
  const [prop] = await tx.select({ country: property.country, timezone: property.timezone }).from(property).where(eq(property.id, scope.propertyId));
  if (!doc || !prop || !isNepal(prop.country)) {
    return { status: 'skipped' as const };
  }
  const number = invoiceNumber(doc);
  const attempt = row.attempts + 1;

  const finish = async (outcome: CbmsOutcome, code: string | null, error: string | null) => {
    const stamp = { attempts: attempt, lastAttemptAt: deps.now, lastCode: code ?? row.lastCode, lastError: error };
    if (outcome.kind === 'synced') {
      await tx.update(cbmsSync).set({ ...stamp, status: 'synced', reason: null, syncedAt: deps.now }).where(eq(cbmsSync.invoiceId, row.invoiceId));
      await recordSystemAudit(tx, scope, { action: 'invoice.cbms_synced', entityType: 'invoice', entityId: row.invoiceId, after: { number, code, realtime: row.realtime, attempts: attempt } });
      return { status: 'synced' as const, code };
    }
    if (outcome.kind === 'retry' && attempt < CBMS_MAX_ATTEMPTS) {
      await tx.update(cbmsSync).set({ ...stamp, reason: outcome.reason }).where(eq(cbmsSync.invoiceId, row.invoiceId));
      await emit(tx, 'cbms.sync', { propertyId: scope.propertyId, invoiceId: row.invoiceId, seq: row.seq }, { dedupeKey: `cbms:${row.invoiceId}:${row.seq}:${attempt}`, delayMs: cbmsRetryDelayMs(attempt) });
      return { status: 'retrying' as const, reason: outcome.reason, code };
    }
    await tx.update(cbmsSync).set({ ...stamp, status: 'failed', reason: outcome.reason }).where(eq(cbmsSync.invoiceId, row.invoiceId));
    await recordSystemAudit(tx, scope, { action: 'invoice.cbms_failed', entityType: 'invoice', entityId: row.invoiceId, after: { number, reason: outcome.reason, code, attempts: attempt } });
    return { status: 'failed' as const, reason: outcome.reason, code };
  };

  // A return names its bill, so it goes after it. An invoice from before CBMS sync (no row) or one that
  // failed is posted anyway: CBMS says whether it knows the bill.
  let refNumber: string | null = null;
  if (doc.series === 'credit_note' && doc.refInvoiceId) {
    const [original] = await tx.select({ invoice, sync: { status: cbmsSync.status } }).from(invoice).leftJoin(cbmsSync, eq(cbmsSync.invoiceId, invoice.id)).where(eq(invoice.id, doc.refInvoiceId));
    if (original?.sync?.status === 'pending') {
      return finish({ kind: 'retry', reason: 'waiting_for_invoice' }, null, null);
    }
    refNumber = original ? invoiceNumber(original.invoice) : null;
  }
  const login = await loadLogin(tx, scope, deps.keyring);
  if (!login) {
    return finish({ kind: 'failed', reason: 'not_configured' }, null, null);
  }
  if (!doc.seller.pan) {
    return finish({ kind: 'failed', reason: 'no_seller_pan' }, null, null);
  }
  const request = cbmsRequest(
    { series: doc.series, fiscalYear: doc.fiscalYear, number, refNumber, reason: doc.reason, buyerName: doc.buyerName, buyerPan: doc.buyerPan, sellerPan: doc.seller.pan, issuedBusinessDate: doc.issuedBusinessDate, currency: doc.currency, totals: doc.totals },
    login,
    { realtime: row.realtime, now: deps.now, timeZone: prop.timezone },
  );
  try {
    const reply = await deps.client.post(request);
    const code = replyCode(reply.status, reply.body);
    const outcome = cbmsOutcome(code, doc.series);
    return finish(outcome, code, outcome.kind === 'synced' ? null : reply.body.slice(0, 500) || null);
  } catch (error) {
    if (error instanceof CbmsUnreachable) {
      return finish({ kind: 'retry', reason: 'unreachable' }, null, error.message.slice(0, 500));
    }
    throw error;
  }
}

/** Starts a new chain for these documents (or every one not yet synced): pending, not real-time, queued now. */
async function resend(tx: DbExecutor, scope: Scope, invoiceId: string | null) {
  const rows = await tx
    .update(cbmsSync)
    .set({ status: 'pending', reason: null, lastError: null, seq: sql`${cbmsSync.seq} + 1`, attempts: 0, realtime: false })
    .where(and(eq(cbmsSync.orgId, scope.orgId), eq(cbmsSync.propertyId, scope.propertyId), ne(cbmsSync.status, 'synced'), invoiceId ? eq(cbmsSync.invoiceId, invoiceId) : undefined))
    .returning({ invoiceId: cbmsSync.invoiceId, seq: cbmsSync.seq });
  for (const row of rows) {
    await emit(tx, 'cbms.sync', { propertyId: scope.propertyId, invoiceId: row.invoiceId, seq: row.seq }, { dedupeKey: `cbms:${row.invoiceId}:${row.seq}:0` });
  }
  return rows.length;
}

function requireNepal(ctx: TenantContext) {
  if (!isNepal(ctx.country)) {
    throw new DomainError('CONFLICT', 'CBMS is for properties in Nepal.', { fieldErrors: { username: ['not_nepal'] } });
  }
}

/**
 * Saves the property's CBMS login, encrypted (never returned or audited), and sends again every document
 * not yet in CBMS: most of them failed for want of it.
 */
export async function saveCbmsLogin(ctx: TenantContext, tx: DbExecutor, input: SaveCbmsLoginData, audit: Audit) {
  requireNepal(ctx);
  const keyring = loadKeyring();
  if (!keyring) {
    throw new DomainError('CONFLICT', 'ENCRYPTION_KEY isn\'t configured on the server.', { fieldErrors: { password: ['no_encryption'] } });
  }
  const sealed = encryptSecret(keyring, secretContext(ctx), JSON.stringify({ username: input.username, password: input.password }));
  await tx
    .insert(propertySecret)
    .values({ orgId: ctx.orgId, propertyId: ctx.propertyId, name: SECRET, ...sealed, updatedBy: ctx.userId })
    .onConflictDoUpdate({ target: [propertySecret.propertyId, propertySecret.name], set: { ...sealed, updatedBy: ctx.userId, updatedAt: new Date() } });
  const resent = await resend(tx, ctx, null);
  await audit({ action: 'cbms.login.save', entityType: 'property', entityId: ctx.propertyId, after: { username: input.username, resent } });
  return { resent };
}

/** "Send again": one document, or every one not yet in CBMS. */
export async function retryCbms(ctx: TenantContext, tx: DbExecutor, input: RetryCbmsData, audit: Audit) {
  requireNepal(ctx);
  if (input.invoiceId) {
    const [row] = await tx.select({ status: cbmsSync.status }).from(cbmsSync).where(and(eq(cbmsSync.orgId, ctx.orgId), eq(cbmsSync.propertyId, ctx.propertyId), eq(cbmsSync.invoiceId, input.invoiceId)));
    if (!row) {
      throw new DomainError('NOT_FOUND', 'This document isn\'t sent to CBMS.', { fieldErrors: { invoiceId: ['not_found'] } });
    }
    if (row.status === 'synced') {
      throw new DomainError('CONFLICT', 'This document is already in CBMS.', { fieldErrors: { invoiceId: ['synced'] } });
    }
  }
  const resent = await resend(tx, ctx, input.invoiceId);
  await audit({ action: 'cbms.retry', entityType: input.invoiceId ? 'invoice' : 'property', entityId: input.invoiceId ?? ctx.propertyId, after: { resent } });
  return { resent };
}

/** What the CBMS settings page shows: whether a login is saved, and the documents not yet in CBMS. */
export async function cbmsOverview(tx: DbExecutor, scope: Scope) {
  const [secret] = await tx
    .select({ updatedAt: propertySecret.updatedAt })
    .from(propertySecret)
    .where(and(eq(propertySecret.orgId, scope.orgId), eq(propertySecret.propertyId, scope.propertyId), eq(propertySecret.name, SECRET)));
  const [prop] = await tx.select({ pan: property.taxId }).from(property).where(eq(property.id, scope.propertyId));
  const counts = await tx
    .select({ status: cbmsSync.status, count: sql<number>`count(*)::int` })
    .from(cbmsSync)
    .where(and(eq(cbmsSync.orgId, scope.orgId), eq(cbmsSync.propertyId, scope.propertyId)))
    .groupBy(cbmsSync.status);
  const unsynced = await tx
    .select({ sync: cbmsSync, invoice })
    .from(cbmsSync)
    .innerJoin(invoice, eq(invoice.id, cbmsSync.invoiceId))
    .where(and(eq(cbmsSync.orgId, scope.orgId), eq(cbmsSync.propertyId, scope.propertyId), ne(cbmsSync.status, 'synced')))
    .orderBy(sql`${cbmsSync.status} = 'failed' desc`, invoice.issuedAt)
    .limit(25);
  const total = (status: 'pending' | 'synced' | 'failed') => counts.find(c => c.status === status)?.count ?? 0;
  return {
    loginSavedAt: secret?.updatedAt.toISOString() ?? null,
    /** The seller's PAN CBMS files the documents under; without one nothing can be sent. */
    sellerPan: prop?.pan ?? null,
    encryptionReady: loadKeyring() !== null,
    counts: { synced: total('synced'), pending: total('pending'), failed: total('failed') },
    unsynced: unsynced.map(({ sync, invoice: doc }) => ({
      invoiceId: doc.id,
      series: doc.series,
      number: invoiceNumber(doc),
      issuedBusinessDate: doc.issuedBusinessDate,
      buyerName: doc.buyerName,
      totalMinor: doc.totals.totalMinor,
      status: sync.status as 'pending' | 'failed',
      reason: sync.reason as CbmsReason | null,
      lastCode: sync.lastCode,
      attempts: sync.attempts,
      lastAttemptAt: sync.lastAttemptAt?.toISOString() ?? null,
    })),
  };
}
