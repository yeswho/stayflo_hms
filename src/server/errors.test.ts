import { describe, expect, it, vi } from 'vitest';
import { DomainError, findPgError, translatePgError, withRetry } from './errors';

const pgError = (code: string, constraint?: string) => Object.assign(new Error(`pg ${code}`), { code, constraint });
const drizzleWrapped = (cause: unknown) => Object.assign(new Error('Failed query: …'), { cause });

describe('findPgError', () => {
  it('finds the Postgres error inside a Drizzle wrapper', () => {
    expect(findPgError(drizzleWrapped(pgError('23505', 'property_org_id_slug_unique')))).toEqual({
      code: '23505',
      constraint: 'property_org_id_slug_unique',
    });
  });

  it('ignores Node-style string codes that are not SQLSTATEs', () => {
    expect(findPgError(Object.assign(new Error('x'), { code: 'ECONNREFUSED' }))).toBeUndefined();
  });
});

describe('translatePgError', () => {
  it.each([
    ['23505', 'CONFLICT'],
    ['23P01', 'CONFLICT'],
    ['23514', 'CONSTRAINT_VIOLATION'],
    ['23503', 'CONSTRAINT_VIOLATION'],
    ['SF001', 'APPEND_ONLY'],
  ])('maps %s to %s', (code, expected) => {
    const translated = translatePgError(drizzleWrapped(pgError(code)));

    expect(translated).toBeInstanceOf(DomainError);
    expect(translated?.code).toBe(expected);
  });

  it('maps the inventory capacity CHECK to NO_AVAILABILITY: a booking lost the race for the last room', () => {
    const translated = translatePgError(drizzleWrapped(pgError('23514', 'room_type_inventory_capacity')));

    expect(translated).toMatchObject({ code: 'NO_AVAILABILITY', fieldErrors: { roomTypeId: ['sold_out'] } });
  });

  it('maps the room_assignment exclusion to ROOM_CONFLICT; other exclusions stay CONFLICT', () => {
    expect(translatePgError(drizzleWrapped(pgError('23P01', 'room_assignment_no_overlap')))).toMatchObject({ code: 'ROOM_CONFLICT', fieldErrors: { roomId: ['occupied'] } });
    expect(translatePgError(pgError('23P01', 'other_exclusion'))?.code).toBe('CONFLICT');
  });

  it('leaves unknown errors (including permission denied) untranslated, so they surface as INTERNAL', () => {
    expect(translatePgError(pgError('42501'))).toBeUndefined();
    expect(translatePgError(new Error('boom'))).toBeUndefined();
  });
});

describe('withRetry', () => {
  it('retries serialization failures and deadlocks, then succeeds', async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(drizzleWrapped(pgError('40001')))
      .mockRejectedValueOnce(pgError('40P01'))
      .mockResolvedValue('ok');

    await expect(withRetry(fn, { baseDelayMs: 0 })).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('gives up after the last attempt', async () => {
    const fn = vi.fn().mockRejectedValue(pgError('40001'));

    await expect(withRetry(fn, { attempts: 3, baseDelayMs: 0 })).rejects.toThrow('pg 40001');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('does not retry other errors', async () => {
    const fn = vi.fn().mockRejectedValue(pgError('23505'));

    await expect(withRetry(fn, { baseDelayMs: 0 })).rejects.toThrow();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
