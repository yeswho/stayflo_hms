import type { RawRevision } from './types';
import * as z from 'zod';
import { addDays, daysBetween } from '@/utils/BusinessDate';
import { toMinor } from '@/utils/money';

// A booking revision in StayFlo's terms (Unit 9.4), read from the partner's raw attributes. Channex's shape
// (booking_revisions): the fake channel sends the same, so one reader serves both. Pure: no database.
// https://docs.channex.io/api-v.1-documentation/bookings-collection

const day = z.iso.date();
const money = z.union([z.string(), z.number()]).transform(String);
const text = z.string().nullish().transform(value => value?.trim() || null);
const count = z.number().int().min(0).nullish().transform(value => value ?? 0);

const Room = z.object({
  booking_room_id: z.string().nullish(),
  room_type_id: z.string().nullish(),
  rate_plan_id: z.string().nullish(),
  checkin_date: day,
  checkout_date: day,
  amount: money.nullish(),
  days: z.record(day, money).nullish(),
  occupancy: z.object({ adults: count, children: count, infants: count }).partial().nullish(),
  is_cancelled: z.boolean().nullish(),
});

const Attributes = z.object({
  booking_id: z.string().min(1),
  status: z.enum(['new', 'modified', 'cancelled']),
  ota_name: text,
  ota_reservation_code: text,
  unique_id: text,
  arrival_date: day,
  departure_date: day,
  amount: money.nullish(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  ota_commission: money.nullish(),
  payment_collect: z.enum(['ota', 'property']).nullish(),
  notes: text,
  inserted_at: z.string().nullish(),
  customer: z.object({ name: text, surname: text, mail: text, phone: text, country: text }).partial().nullish(),
  guarantee: z.object({ card_type: text, card_number: text }).partial().nullish(),
  rooms: z.array(Room).max(20),
});

export type RevisionRoom = {
  /** Stable across revisions of one booking: the partner's room ID, else its position. */
  key: string;
  roomCode: string | null;
  rateCode: string | null;
  arrival: string;
  departure: string;
  adults: number;
  children: number;
  /** The price of each night in minor units, as the guest booked it on the OTA. */
  nights: { night: string; amountMinor: bigint }[];
};

export type ChannelRevision = {
  revisionId: string;
  bookingId: string;
  kind: 'new' | 'modify' | 'cancel';
  /** When the partner received it: revisions of one booking apply in this order. */
  receivedAt: string | null;
  otaName: string;
  otaCode: string;
  arrival: string;
  departure: string;
  currency: string;
  amountMinor: bigint | null;
  commissionMinor: bigint | null;
  /** `ota`: the OTA collected the money (prepaid); `property`: the hotel collects it. */
  paymentCollect: 'ota' | 'property';
  guest: { firstName: string; lastName: string; email: string | null; phone: string | null; country: string | null };
  notes: string | null;
  /** The card the OTA passed on, masked (never the number: StayFlo is outside PCI card-data scope). */
  card: { type: string | null; last4: string | null } | null;
  rooms: RevisionRoom[];
};

const KIND = { new: 'new', modified: 'modify', cancelled: 'cancel' } as const;

/** Splits a room's total over its nights when the partner gave no per-night prices: remainder on night 1. */
function spread(totalMinor: bigint, nights: string[]) {
  const each = totalMinor / BigInt(nights.length);
  const first = totalMinor - each * BigInt(nights.length - 1);
  return nights.map((night, i) => ({ night, amountMinor: i === 0 ? first : each }));
}

function stayNights(arrival: string, departure: string) {
  return Array.from({ length: Math.max(daysBetween(arrival, departure), 0) }, (_, i) => addDays(arrival, i));
}

/**
 * Reads a raw revision, or throws an Error saying what is unusable (the booking then waits for a person).
 * Amounts must be in `currency`, the property's: another currency is refused.
 */
export function parseRevision(raw: RawRevision, currency: string): ChannelRevision {
  const parsed = Attributes.safeParse(raw.attributes);
  if (!parsed.success) {
    throw new Error(`unreadable: ${parsed.error.issues.slice(0, 3).map(issue => `${issue.path.join('.')} ${issue.message}`).join('; ')}`);
  }
  const a = parsed.data;
  if (a.currency !== currency) {
    throw new Error(`currency_mismatch: ${a.currency}`);
  }
  const minor = (value: string | null | undefined) => (value == null || value === '' ? null : toMinor(value, currency));
  const rooms = a.rooms.filter(room => !room.is_cancelled).map((room, index): RevisionRoom => {
    const nights = stayNights(room.checkin_date, room.checkout_date);
    if (nights.length === 0) {
      throw new Error(`unreadable: room ${index + 1} has no nights`);
    }
    const days = room.days ?? {};
    const priced = nights.every(night => days[night] !== undefined)
      ? nights.map(night => ({ night, amountMinor: toMinor(days[night]!, currency) }))
      : spread(minor(room.amount) ?? 0n, nights);
    return {
      key: room.booking_room_id ?? `#${index + 1}`,
      roomCode: room.room_type_id ?? null,
      rateCode: room.rate_plan_id ?? null,
      arrival: room.checkin_date,
      departure: room.checkout_date,
      adults: Math.max(room.occupancy?.adults ?? 1, 1),
      children: room.occupancy?.children ?? 0,
      nights: priced,
    };
  });
  const digits = a.guarantee?.card_number?.replace(/\D/g, '') ?? '';
  return {
    revisionId: raw.id,
    bookingId: a.booking_id,
    kind: KIND[a.status],
    receivedAt: a.inserted_at ?? null,
    otaName: a.ota_name ?? 'OTA',
    otaCode: (a.ota_reservation_code ?? a.unique_id ?? a.booking_id).slice(0, 100),
    arrival: a.arrival_date,
    departure: a.departure_date,
    currency: a.currency,
    amountMinor: minor(a.amount),
    commissionMinor: minor(a.ota_commission),
    paymentCollect: a.payment_collect === 'ota' ? 'ota' : 'property',
    guest: {
      firstName: (a.customer?.name ?? '').slice(0, 100) || 'OTA guest',
      lastName: (a.customer?.surname ?? '').slice(0, 100),
      email: a.customer?.mail?.toLowerCase().slice(0, 254) ?? null,
      phone: a.customer?.phone?.slice(0, 30) ?? null,
      country: a.customer?.country?.toUpperCase().slice(0, 2) ?? null,
    },
    notes: a.notes?.slice(0, 500) ?? null,
    card: a.guarantee ? { type: a.guarantee.card_type ?? null, last4: digits.length >= 4 ? digits.slice(-4) : null } : null,
    rooms,
  };
}
