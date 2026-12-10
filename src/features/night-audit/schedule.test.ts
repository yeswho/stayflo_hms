import { describe, expect, it } from 'vitest';
import { localInstant } from '@/utils/BusinessDate';
import { auditDueAt, isAuditDue } from './schedule';

describe('scheduled night audit due time (Unit 4.11, FR-14.3)', () => {
  it('runs after midnight on the morning after the business date, in Kathmandu (+05:45)', () => {
    expect(auditDueAt('2026-12-07', '02:00', 'Asia/Kathmandu').toISOString()).toBe('2026-12-07T20:15:00.000Z');
    expect(auditDueAt('2026-12-07', '00:30:00', 'Asia/Kathmandu').toISOString()).toBe('2026-12-07T18:45:00.000Z');
  });

  it('runs the same evening for a time from noon on', () => {
    expect(auditDueAt('2026-12-07', '23:30', 'Asia/Kathmandu').toISOString()).toBe('2026-12-07T17:45:00.000Z');
    expect(auditDueAt('2026-12-07', '12:00', 'Asia/Kathmandu').toISOString()).toBe('2026-12-07T06:15:00.000Z');
  });

  it('follows each property\'s own zone', () => {
    expect(auditDueAt('2026-12-07', '02:00', 'Asia/Kolkata').toISOString()).toBe('2026-12-07T20:30:00.000Z');
    expect(auditDueAt('2026-12-07', '02:00', 'UTC').toISOString()).toBe('2026-12-08T02:00:00.000Z');
    expect(auditDueAt('2026-12-07', '02:00', 'America/New_York').toISOString()).toBe('2026-12-08T07:00:00.000Z');
    expect(auditDueAt('2026-07-07', '02:00', 'America/New_York').toISOString()).toBe('2026-07-08T06:00:00.000Z');
    // +13:45 in the southern summer: the morning after is still the previous day in UTC
    expect(auditDueAt('2026-12-07', '02:00', 'Pacific/Chatham').toISOString()).toBe('2026-12-07T12:15:00.000Z');
  });

  it('is due from that minute on, not before', () => {
    expect(isAuditDue(new Date('2026-12-07T20:14:59Z'), '2026-12-07', '02:00', 'Asia/Kathmandu')).toBe(false);
    expect(isAuditDue(new Date('2026-12-07T20:15:00Z'), '2026-12-07', '02:00', 'Asia/Kathmandu')).toBe(true);
    // A day behind (the audit missed a night): due at once
    expect(isAuditDue(new Date('2026-12-10T00:00:00Z'), '2026-12-07', '02:00', 'Asia/Kathmandu')).toBe(true);
  });

  it('handles clock changes: a skipped time runs just after, a repeated one the first time', () => {
    // New York springs forward 2026-03-08 02:00 → 03:00: 02:30 doesn't exist
    expect(localInstant('2026-03-08', '02:30', 'America/New_York').toISOString()).toBe('2026-03-08T07:30:00.000Z');
    // Falls back 2026-11-01 02:00 → 01:00: 01:30 happens twice; the first is EDT (-4)
    expect(localInstant('2026-11-01', '01:30', 'America/New_York').toISOString()).toBe('2026-11-01T05:30:00.000Z');
  });
});
