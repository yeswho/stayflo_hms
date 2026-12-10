import { addDays, localInstant } from '@/utils/BusinessDate';

// When a scheduled night audit is due (FR-14.3, Unit 4.11). Pure: the tick job and its tests use it.

/**
 * The instant the scheduled audit of `businessDate` is due, at the property's `night_audit_time`, local.
 * Hotels close the day around midnight: a time before noon (02:00) is on the morning after the business
 * date, a time from noon on (23:30) the evening of it.
 */
export function auditDueAt(businessDate: string, time: string, timeZone: string): Date {
  const hour = Number.parseInt(time.slice(0, 2), 10);
  return localInstant(hour < 12 ? addDays(businessDate, 1) : businessDate, time, timeZone);
}

/** Whether the scheduled audit of `businessDate` is due at `now`. */
export function isAuditDue(now: Date, businessDate: string, time: string, timeZone: string): boolean {
  return now.getTime() >= auditDueAt(businessDate, time, timeZone).getTime();
}
