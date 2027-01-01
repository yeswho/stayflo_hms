// Error taxonomy for actions (ARCHITECTURE §3). Services throw DomainError; Postgres errors are
// translated here in one place; action() turns both into an ActionResult.

export type ErrorCode
  = | 'VALIDATION_ERROR'
    | 'UNAUTHENTICATED'
    | 'NO_ORGANIZATION'
    | 'FORBIDDEN'
    | 'NOT_FOUND'
    | 'TENANT_CHANGED'
    /** The hotel group is suspended by the platform (ARCHITECTURE §8.4): reads work, writes don't. */
    | 'TENANT_SUSPENDED'
    /** Over the group's plan (FR-16.1, src/server/planLimits.ts); `fieldErrors.plan` names the limits. */
    | 'PLAN_LIMIT'
    | 'IDEMPOTENCY_KEY_REUSED'
    | 'CONFLICT'
    | 'CONSTRAINT_VIOLATION'
    | 'APPEND_ONLY'
    | 'NO_AVAILABILITY'
    | 'VERSION_CONFLICT'
    | 'ROOM_CONFLICT'
    /** Too many tries from a public page (guest QR, ADR-026); `fieldErrors.retryAfter` holds seconds. */
    | 'RATE_LIMITED'
    | 'INTERNAL';

export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly fieldErrors?: Record<string, string[]>;

  constructor(code: ErrorCode, message: string, options: { fieldErrors?: Record<string, string[]>; cause?: unknown } = {}) {
    super(message, { cause: options.cause });
    this.name = 'DomainError';
    this.code = code;
    this.fieldErrors = options.fieldErrors;
  }
}

type PgErrorLike = { code?: unknown; constraint?: unknown; cause?: unknown };

/** The Postgres error inside `error`. Drizzle wraps driver errors in `cause`, so unwrap a few levels. */
export function findPgError(error: unknown): { code: string; constraint?: string } | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current && typeof current === 'object'; depth++) {
    const candidate = current as PgErrorLike;
    if (typeof candidate.code === 'string' && /^[0-9A-Z]{5}$/.test(candidate.code)) {
      return {
        code: candidate.code,
        constraint: typeof candidate.constraint === 'string' ? candidate.constraint : undefined,
      };
    }
    current = candidate.cause;
  }
  return undefined;
}

const PG_ERROR_CODES: Record<string, { code: ErrorCode; message: string }> = {
  '23505': { code: 'CONFLICT', message: 'A record with these details already exists.' },
  '23P01': { code: 'CONFLICT', message: 'This overlaps with an existing record.' },
  '23514': { code: 'CONSTRAINT_VIOLATION', message: 'The change breaks a business rule.' },
  '23503': { code: 'CONSTRAINT_VIOLATION', message: 'The change refers to a record that does not exist.' },
  'SF001': { code: 'APPEND_ONLY', message: 'Ledger and audit records cannot be changed. Post a reversal instead.' },
};

/**
 * Maps a known Postgres error to a DomainError, keeping the constraint name for later, more specific
 * mappings (the inventory capacity CHECK → NO_AVAILABILITY, the room_assignment exclusion → ROOM_CONFLICT).
 * Unknown errors return undefined.
 */
export function translatePgError(error: unknown): DomainError | undefined {
  const pg = findPgError(error);
  // Selling past capacity: another booking took the last room between the check and the update (ADR-005)
  if (pg?.code === '23514' && pg.constraint === 'room_type_inventory_capacity') {
    return new DomainError('NO_AVAILABILITY', 'This room type just sold out for these dates.', { fieldErrors: { roomTypeId: ['sold_out'] }, cause: error });
  }
  // Two holds on one room for the same night: another assignment or block got there first (ADR-005)
  if (pg?.code === '23P01' && pg.constraint === 'room_assignment_no_overlap') {
    return new DomainError('ROOM_CONFLICT', 'This room is already taken for some of these nights.', { fieldErrors: { roomId: ['occupied'] }, cause: error });
  }
  // Two confirmed events in one venue at the same time (ADR-042): another confirm committed first
  if (pg?.code === '23P01' && pg.constraint === 'event_session_no_overlap') {
    return new DomainError('CONFLICT', 'Another confirmed event has this venue at that time.', { fieldErrors: { venueId: ['taken'] }, cause: error });
  }
  // More of a shared item than the hotel owns, at once, for confirmed events (Unit 15.6): another confirm got there first
  if (pg?.code === '23514' && pg.constraint === 'event_equipment_owned') {
    return new DomainError('CONFLICT', 'Confirmed events already have all of this equipment at that time.', { fieldErrors: { equipment: ['short'] }, cause: error });
  }
  // A website address another hotel already has (Unit 10.2): unique across every tenant, so RLS can't pre-check it
  if (pg?.code === '23505' && pg.constraint === 'website_slug_unique') {
    return new DomainError('CONFLICT', 'Another hotel already uses this address. Choose another one.', { fieldErrors: { slug: ['taken'] }, cause: error });
  }
  // A hotel's own domain (Unit 10.4): one per property, and one active site per name across every tenant
  if (pg?.code === '23505' && pg.constraint === 'website_domain_property_unique') {
    return new DomainError('CONFLICT', 'The site already has a domain. Remove it first.', { fieldErrors: { hostname: ['exists'] }, cause: error });
  }
  if (pg?.code === '23505' && pg.constraint === 'website_domain_active_unique') {
    return new DomainError('CONFLICT', 'Another hotel\'s site already uses this domain.', { fieldErrors: { hostname: ['taken'] }, cause: error });
  }
  // Two company accounts with one name at a property (Unit 11.3), saved at the same moment
  if (pg?.code === '23505' && pg.constraint === 'company_account_name_unique') {
    return new DomainError('CONFLICT', 'Another company account already has this name.', { fieldErrors: { name: ['taken'] }, cause: error });
  }
  // A posting while the day's night audit runs (ADR-018): it waits until the audit closes the day
  if (pg?.code === 'SF002') {
    return new DomainError('CONFLICT', 'Night audit is running: postings are paused until it closes the day.', { fieldErrors: { businessDate: ['auditing'] }, cause: error });
  }
  const mapped = pg && PG_ERROR_CODES[pg.code];
  if (!pg || !mapped) {
    return undefined;
  }
  return new DomainError(mapped.code, mapped.message, { cause: error });
}

/** Serialization failure and deadlock: the transaction can safely run again from the start. */
function isRetryableTransactionError(error: unknown): boolean {
  const code = findPgError(error)?.code;
  return code === '40001' || code === '40P01';
}

/** Runs `fn`, retrying up to `attempts` times on serialization failures and deadlocks, with jittered backoff. */
export async function withRetry<T>(fn: () => Promise<T>, options: { attempts?: number; baseDelayMs?: number } = {}): Promise<T> {
  const attempts = options.attempts ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 20;

  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      if (attempt >= attempts || !isRetryableTransactionError(error)) {
        throw error;
      }
      const delay = baseDelayMs * 2 ** (attempt - 1) * (0.5 + Math.random());
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
}
