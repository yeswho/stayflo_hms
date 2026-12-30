import type { AttendeeData, ImportAttendeesData, SaveAttendeesData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import type { TenantContext } from '@/server/tenant';
import { Buffer } from 'node:buffer';
import { and, count, eq, max } from 'drizzle-orm';
import { ParseError, parseFile } from '@/features/imports';
import { DomainError } from '@/server/errors';
import { AttendeeInput, MAX_ATTENDEE_FILE_BYTES, MAX_ATTENDEES } from '../model';
import { eventAttendee } from '../schema';
import { lockEvent } from './events';
import 'server-only';

// An event's guest list (Unit 14.4, FR-27.4): typed in on the event page (a save replaces the list) or
// added from a CSV or Excel file, read here in the action. At most 1,000 names; printed as the attendance
// sheet. A cancelled or lost event's list is kept as it was.

type Audit = (entry: AuditEntry) => Promise<void>;

async function lockOpen(tx: DbExecutor, ctx: TenantContext, eventId: string) {
  const ev = await lockEvent(tx, ctx, eventId);
  if (ev.status === 'cancelled' || ev.status === 'lost') {
    throw new DomainError('CONFLICT', 'This event is over; its guest list can\'t change.', { fieldErrors: { status: [ev.status] } });
  }
  return ev;
}

const rowsOf = (ctx: TenantContext, eventId: string, attendees: AttendeeData[], from: number) =>
  attendees.map((a, i) => ({ orgId: ctx.orgId, propertyId: ctx.propertyId, eventId, ...a, sort: from + i }));

export async function saveAttendees(ctx: TenantContext, tx: DbExecutor, input: SaveAttendeesData, audit: Audit) {
  const ev = await lockOpen(tx, ctx, input.eventId);
  const scope = and(eq(eventAttendee.orgId, ctx.orgId), eq(eventAttendee.eventId, ev.id));
  const [before] = await tx.select({ n: count() }).from(eventAttendee).where(scope);
  await tx.delete(eventAttendee).where(scope);
  if (input.attendees.length > 0) {
    await tx.insert(eventAttendee).values(rowsOf(ctx, ev.id, input.attendees, 0));
  }
  await audit({ action: 'event.attendees.save', entityType: 'event', entityId: ev.id, before: { attendees: before?.n ?? 0 }, after: { attendees: input.attendees.length } });
  return { eventId: ev.id, attendees: input.attendees.length };
}

// Headings a guest list uses for each field, in English and Nepali, compared without case or punctuation
const HEADINGS: Record<keyof AttendeeData, RegExp> = {
  name: /^(?:name|fullname|participant|participantname|attendee|guest|guestname|नाम|पुरानाम|सहभागी)$/,
  organisation: /^(?:organi[sz]ation|organi[sz]ationname|org|company|institution|office|संस्था|संगठन|कार्यालय)$/,
  phone: /^(?:phone|phoneno|phonenumber|mobile|mobileno|mobilenumber|contact|contactno|tel|telephone|फोन|मोबाइल|सम्पर्क)$/,
  email: /^(?:email|emailaddress|mail|इमेल)$/,
};
const squash = (heading: string) => heading.toLowerCase().replace(/[\s._\-/()#:]+/g, '');

/**
 * Which column holds each field. A sheet whose headings name no column as the name has no header row: its
 * first row is a guest, and its columns are read as name, organisation, phone and email in that order.
 */
function columnsOf(columns: string[]): { map: Partial<Record<keyof AttendeeData, number>>; headed: boolean } {
  const map: Partial<Record<keyof AttendeeData, number>> = {};
  columns.forEach((heading, i) => {
    for (const field of Object.keys(HEADINGS) as (keyof AttendeeData)[]) {
      if (map[field] === undefined && HEADINGS[field].test(squash(heading))) {
        map[field] = i;
      }
    }
  });
  return map.name === undefined ? { map: { name: 0, organisation: 1, phone: 2, email: 3 }, headed: false } : { map, headed: true };
}

export async function importAttendees(ctx: TenantContext, tx: DbExecutor, input: ImportAttendeesData, audit: Audit) {
  const bytes = new Uint8Array(Buffer.from(input.data, 'base64'));
  if (bytes.length > MAX_ATTENDEE_FILE_BYTES) {
    throw new DomainError('VALIDATION_ERROR', 'This file is too large for a guest list.', { fieldErrors: { file: ['too_large'] } });
  }
  let sheet;
  try {
    sheet = await parseFile(bytes, input.format);
  } catch (error) {
    if (error instanceof ParseError) {
      throw new DomainError('VALIDATION_ERROR', 'This file can\'t be read as a guest list.', { fieldErrors: { file: [error.code === 'too_many_rows' ? 'too_many' : error.code] } });
    }
    throw error;
  }
  const { map, headed } = columnsOf(sheet.columns);
  const records = [
    ...(headed ? [] : [{ rowNo: sheet.rows[0] ? sheet.rows[0].rowNo - 1 : 1, cells: sheet.columns.map(c => (/^Column \d+$/.test(c) ? '' : c)) }]),
    ...sheet.rows,
  ];
  const cell = (cells: string[], field: keyof AttendeeData) => (map[field] === undefined ? '' : (cells[map[field]] ?? '').trim());
  const attendees: AttendeeData[] = [];
  const bad: number[] = [];
  for (const record of records) {
    const raw = { name: cell(record.cells, 'name'), organisation: cell(record.cells, 'organisation'), phone: cell(record.cells, 'phone'), email: cell(record.cells, 'email') };
    if (Object.values(raw).every(v => v === '')) {
      continue;
    }
    const parsed = AttendeeInput.safeParse(raw);
    if (parsed.success) {
      attendees.push(parsed.data);
    } else {
      bad.push(record.rowNo);
    }
  }
  if (bad.length > 0) {
    throw new DomainError('VALIDATION_ERROR', 'Some rows have no name, or a name, phone or email that is too long or not valid.', { fieldErrors: { file: ['invalid_rows'], rows: bad.slice(0, 10).map(String), count: [String(bad.length)] } });
  }
  if (attendees.length === 0) {
    throw new DomainError('VALIDATION_ERROR', 'This file has no names in it.', { fieldErrors: { file: ['empty'] } });
  }

  const ev = await lockOpen(tx, ctx, input.eventId);
  const [existing] = await tx.select({ n: count(), last: max(eventAttendee.sort) }).from(eventAttendee).where(and(eq(eventAttendee.orgId, ctx.orgId), eq(eventAttendee.eventId, ev.id)));
  const already = existing?.n ?? 0;
  if (already + attendees.length > MAX_ATTENDEES) {
    throw new DomainError('VALIDATION_ERROR', `A guest list holds at most ${MAX_ATTENDEES} names.`, { fieldErrors: { file: ['too_many'], limit: [String(MAX_ATTENDEES)], room: [String(MAX_ATTENDEES - already)] } });
  }
  await tx.insert(eventAttendee).values(rowsOf(ctx, ev.id, attendees, (existing?.last ?? -1) + 1));
  await audit({ action: 'event.attendees.import', entityType: 'event', entityId: ev.id, after: { fileName: input.fileName, format: input.format, added: attendees.length, attendees: already + attendees.length } });
  return { eventId: ev.id, added: attendees.length, attendees: already + attendees.length };
}
