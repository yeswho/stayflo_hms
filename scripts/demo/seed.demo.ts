// The demo hotel for the sales videos (docs/sales/video-series.md §9): Hotel Himali Aangan in Kathmandu, of
// Thapa Hospitality, in the *development* database, built through StayFlo's own actions so every number on
// screen is one the app worked out itself.
//
// It plays three real days, 28–30 December 2026 (check-ins, room service, laundry, payments, check-outs and a
// night audit each night), and stops on the evening of the 31st with the night audit not yet run:
//   - 34 of 40 rooms occupied tonight, with an arrival who never came (Rajesh Adhikari) and a guest due out
//     who is still in room 308 (Rohan Mehta): the loose ends Episode 3 shows night audit catching;
//   - a café sale on a house account nobody has paid yet;
//   - room 204 taken by an online-travel-agency booking (the Beckers), room 311's guest with room service
//     and laundry on her bill, room 108 just vacated and still dirty;
//   - a menu, a catering menu, three venues, a confirmed wedding reception in February and an NGO training
//     in January, and a trekking group holding rooms in January;
//   - Episode 2's travel-agency training: two days in Everest Hall in nine days' time, lunches split veg and
//     chicken, and its block of 20 rooms with 16 picked up, linked to the event.
//
// Run (needs `npx tsx scripts/demo/clerk.ts` first, Postgres up and migrated):
//   npx vitest run --config scripts/demo/vitest.config.ts
// DEMO_SLUG picks the property's address (default himali-aangan); a property can only be seeded once, since
// the ledger it writes can't be deleted, so a retake uses a new slug.

import type { DbExecutor } from '@/server/tx';
import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';
import { createEvent, createVenue, linkEventGroup, setEventStatus } from '@/features/events/actions';
import { createHouseAccount, postCharge, recordPayment } from '@/features/folio/actions';
import { checkIn, checkOut } from '@/features/frontdesk/actions';
import { createGuest } from '@/features/guests/actions';
import { bulkAddRooms, createRoomType, setHkStatus } from '@/features/inventory/actions';
import { issueInvoice } from '@/features/invoicing/actions';
import { runAuditStep } from '@/features/night-audit';
import { startAudit } from '@/features/night-audit/actions';
import { completeSetup, setBaseRate } from '@/features/onboarding/actions';
import { countCash } from '@/features/payables/actions';
import { cashPosition } from '@/features/payables/service/cash';
import { createRatePlan } from '@/features/rates/actions';
import { assignRoom, createGroupBlock, createReservation, pickUpReservation } from '@/features/reservations/actions';
import { createMenuCategory, createMenuItem, deliverKitchenOrder, markKitchenOrderReady, placeKitchenOrder, startKitchenOrder } from '@/features/restaurant/actions';
import { createProperty } from '@/features/tenancy/actions';

import { db } from '@/libs/DB';
import { businessDay, chargeCode, event, folio, folioPosting, organization, orgMember, outbox, property, propertyMember, ratePlan, reservation, room, roomType } from '@/models/Schema';
import { systemTransaction } from '@/server/tx';
import { toDecimalString } from '@/utils/money';
import { runJob } from '@/workers/runJob';
import { ensureDemoClerk, STAFF } from './clerk';

const h = vi.hoisted(() => ({ session: {} as Record<string, unknown> }));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));

const SLUG = process.env.DEMO_SLUG || 'himali-aangan';
/** The developer's own Clerk account, made an admin of the group so they can open the demo hotel. */
const DEVELOPER = process.env.DEMO_DEVELOPER_USER_ID || 'user_3NAU18wyeeVzaV2dd6gwl3GKeUw';
// Three days run and closed, the fourth left open for the recording's night audit. That fourth day is
// yesterday in Kathmandu, as at a real 2 a.m. audit, so closing it brings the hotel to today and not past it.
// DEMO_D0 pins the first day.
const kathmanduToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kathmandu' }).format(new Date());
const day = (n: number) => {
  const start = process.env.DEMO_D0 || kathmanduToday;
  const offset = process.env.DEMO_D0 ? n : n - 4;
  const date = new Date(`${start}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};
const D0 = day(0);
const D3 = day(3);

type Result = { ok: true; data: any } | { ok: false; error: unknown };
type Action = (context: object) => Promise<Result>;

let ORG = '';
let users: Record<string, string> = {};
let propertyId = '';

function as(key: string) {
  h.session = { userId: users[key] ?? key, orgId: ORG, orgRole: key === 'thapa' ? 'org:admin' : 'org:member' };
}

async function call(fn: unknown, input: object, label = ''): Promise<any> {
  const result = await (fn as Action)({ propertySlug: SLUG, propertyId, idempotencyKey: randomUUID(), input });
  if (!result.ok) {
    throw new Error(`${label || (fn as { name?: string }).name || 'action'} failed: ${JSON.stringify(result.error)}`);
  }
  return result.data;
}

const system = <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(db as unknown as DbExecutor, fn);

/** Runs the queued night audit steps as the worker would, until none is left. */
async function drainAudit() {
  for (let round = 0; round < 30; round++) {
    const rows = await system(tx => tx.select().from(outbox).where(and(eq(outbox.orgId, ORG), eq(outbox.topic, 'night_audit.step'), isNull(outbox.dispatchedAt))).orderBy(asc(outbox.createdAt)));
    if (rows.length === 0) {
      return;
    }
    for (const row of rows) {
      await system(tx => tx.update(outbox).set({ dispatchedAt: new Date() }).where(eq(outbox.id, row.id)));
      await runJob(db as unknown as DbExecutor, { id: row.id, topic: row.topic, orgId: row.orgId, payload: row.payload, maxAttempts: 3 }, runAuditStep as never);
    }
  }
  throw new Error('the audit kept queueing steps');
}

async function nightAudit() {
  as('bikash');
  // The drawer is counted before the audit (Unit 15.3): a float of NPR 20,000 the first night, then exactly
  // what it should hold
  const position = await system(tx => cashPosition(tx, { orgId: ORG, propertyId }));
  const expected = position.expectedMinor < 0n ? 0n : position.expectedMinor;
  await call(countCash, {
    mode: 'total',
    total: position.last === null ? '20000' : toDecimalString(expected, 'NPR'),
    reason: position.expectedMinor < 0n ? 'Float topped up from the safe' : null,
  }, 'countCash');
  await call(startAudit, {}, 'startAudit');
  await drainAudit();
  const [p] = await system(tx => tx.select({ date: property.currentBusinessDate }).from(property).where(eq(property.id, propertyId)));
  console.log(`  night audit done; business date now ${p!.date}`);
}

const stay = async (id: string) => (await system(tx => tx.select().from(reservation).where(eq(reservation.id, id))))[0]!;
const guestFolio = async (reservationId: string) => (await system(tx => tx.select({ id: folio.id }).from(folio).where(eq(folio.reservationId, reservationId)).orderBy(asc(folio.createdAt))))[0]!.id;
const balanceOf = async (folioId: string) => (await system(tx => tx.select({ amount: folioPosting.amountMinor }).from(folioPosting).where(eq(folioPosting.folioId, folioId)))).reduce((sum, p) => sum + p.amount, 0n);
const rupees = (minor: bigint) => `${minor / 100n}.${(minor % 100n).toString().padStart(2, '0')}`;

const registration = (purposeOfVisit: string, arrivedFrom: string, nextDestination: string) =>
  ({ purposeOfVisit, arrivedFrom, nextDestination, cardSigned: true, idScanKeys: [], roomNotReady: null });

it('seeds Hotel Himali Aangan', { timeout: 30 * 60_000 }, async () => {
  // People: the Clerk organization and users, mirrored the way the Clerk webhook would
  const clerk = await ensureDemoClerk([DEVELOPER]);
  ORG = clerk.orgId;
  users = clerk.users;
  console.log(`org ${ORG}`);

  await system(async (tx) => {
    await tx.insert(organization).values({ id: ORG, name: 'Thapa Hospitality', clerkUpdatedAt: 0 }).onConflictDoNothing();
    const people = [
      ...STAFF.map(p => ({ userId: users[p.key]!, displayName: `${p.firstName} ${p.lastName}`, clerkRole: p.admin ? 'org:admin' : 'org:member' })),
      { userId: DEVELOPER, displayName: 'Yeshu', clerkRole: 'org:admin' },
    ];
    await tx.insert(orgMember).values(people.map(p => ({ orgId: ORG, ...p, clerkMembershipId: `demo_${p.userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 }))).onConflictDoNothing();
  });

  // The hotel, created by its owner. A property left by a run that stopped before its rooms is picked up again.
  as('thapa');
  const [existing] = await system(tx => tx.select({ id: property.id }).from(property).where(and(eq(property.orgId, ORG), eq(property.slug, SLUG))));
  if (existing) {
    const [anyType] = await system(tx => tx.select({ id: roomType.id }).from(roomType).where(eq(roomType.propertyId, existing.id)));
    if (anyType) {
      throw new Error(`${SLUG} already exists in ${ORG}. Its ledger can't be deleted: seed a retake under another DEMO_SLUG.`);
    }
    propertyId = existing.id;
  } else {
    const created = await (createProperty as unknown as Action)({
      idempotencyKey: randomUUID(),
      input: {
        name: 'Hotel Himali Aangan',
        slug: SLUG,
        currency: 'NPR',
        timezone: 'Asia/Kathmandu',
        fiscalCalendar: 'nepal',
        country: 'NP',
        checkinTime: '14:00',
        checkoutTime: '12:00',
        nightAuditTime: '',
        taxId: '601234567',
        address: { line1: 'Jyatha Marg, Thamel', city: 'Kathmandu', district: 'Kathmandu', province: 'Bagmati', postalCode: '44600' },
      },
    });
    if (!created.ok) {
      throw new Error(`createProperty: ${JSON.stringify(created.error)}`);
    }
    propertyId = created.data.id;
  }
  // Start three days back, before any rooms exist, so inventory and prices begin on the 28th. A business
  // day can't be moved (a trigger guards it), but the property's first, untouched one can be replaced.
  await system(async (tx) => {
    await tx.delete(businessDay).where(eq(businessDay.propertyId, propertyId));
    await tx.insert(businessDay).values({ orgId: ORG, propertyId, businessDate: D0 });
    await tx.update(property).set({ currentBusinessDate: D0 }).where(eq(property.id, propertyId));
    await tx.insert(propertyMember).values([
      ...STAFF.map(p => ({ orgId: ORG, propertyId, userId: users[p.key]!, role: p.role, grantedBy: users.thapa! })),
      { orgId: ORG, propertyId, userId: DEVELOPER, role: 'general_manager' as const, grantedBy: users.thapa! },
    ]).onConflictDoNothing();
  });
  console.log(`property ${SLUG} (${propertyId})`);

  // Rooms: 40 across four types
  const types = {
    STD: await call(createRoomType, { code: 'STD', name: 'Standard Double', baseOccupancy: 2, maxOccupancy: 2, maxAdults: 2, maxChildren: 1 }).then(d => d.id as string),
    DLX: await call(createRoomType, { code: 'DLX', name: 'Deluxe Double', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3, maxChildren: 1 }).then(d => d.id as string),
    PRM: await call(createRoomType, { code: 'PRM', name: 'Premier Mountain View', baseOccupancy: 2, maxOccupancy: 3, maxAdults: 3, maxChildren: 1 }).then(d => d.id as string),
    SUI: await call(createRoomType, { code: 'SUI', name: 'Heritage Suite', baseOccupancy: 2, maxOccupancy: 4, maxAdults: 3, maxChildren: 2 }).then(d => d.id as string),
  };
  await call(bulkAddRooms, { roomTypeId: types.STD, prefix: '', from: 101, to: 110, floor: '1', features: [] });
  await call(bulkAddRooms, { roomTypeId: types.DLX, prefix: '', from: 201, to: 215, floor: '2', features: [] });
  await call(bulkAddRooms, { roomTypeId: types.PRM, prefix: '', from: 301, to: 312, floor: '3', features: [] });
  await call(bulkAddRooms, { roomTypeId: types.SUI, prefix: '', from: 401, to: 403, floor: '4', features: [] });
  await call(setBaseRate, { taxInclusive: false, prices: [
    { roomTypeId: types.STD, amount: '2500' },
    { roomTypeId: types.DLX, amount: '3500' },
    { roomTypeId: types.PRM, amount: '4500' },
    { roomTypeId: types.SUI, amount: '7500' },
  ] });
  await call(completeSetup, {});
  const rooms = Object.fromEntries((await system(tx => tx.select({ id: room.id, number: room.number }).from(room).where(eq(room.propertyId, propertyId)))).map(r => [r.number, r.id]));
  const [bar] = await system(tx => tx.select({ id: ratePlan.id }).from(ratePlan).where(and(eq(ratePlan.propertyId, propertyId), eq(ratePlan.code, 'BAR'))));
  const plans = {
    BAR: bar!.id,
    BB: await call(createRatePlan, { code: 'BB', name: 'Bed & Breakfast', mealPlan: 'CP', taxInclusive: false, bookableOnline: true, isPrivate: false, pricing: { kind: 'amount', parentId: bar!.id, amount: '500' }, cancellationPolicy: { type: 'free_until', before: { value: 2, unit: 'days' }, fee: { type: 'first_night' } }, sort: 1 }).then(d => d.id as string),
  };
  // Clean rooms to start with
  for (const r of await system(tx => tx.select({ id: room.id, number: room.number, hkStatus: room.hkStatus }).from(room).where(eq(room.propertyId, propertyId)))) {
    if (r.hkStatus !== 'inspected') {
      await call(setHkStatus, { roomId: r.id, from: r.hkStatus, to: 'inspected' }, `setHkStatus ${r.number}`);
    }
  }
  console.log('rooms and rates ready');

  // Charge codes and the menu
  const codes = Object.fromEntries((await system(tx => tx.select({ id: chargeCode.id, code: chargeCode.code }).from(chargeCode).where(eq(chargeCode.propertyId, propertyId)))).map(c => [c.code, c.id]));
  const category = (name: string, nameNe: string, kind: 'room_service' | 'catering', sort: number) => call(createMenuCategory, { name, nameNe, kind, sort }).then(d => d.id as string);
  const nepali = await category('Nepali Khana', 'नेपाली खाना', 'room_service', 1);
  const continental = await category('Continental', 'कन्टिनेन्टल', 'room_service', 2);
  const drinks = await category('Drinks', 'पेय पदार्थ', 'room_service', 3);
  const banquet = await category('Banquet & Events', 'भोज र कार्यक्रम', 'catering', 4);
  const menu: Record<string, string> = {};
  const item = async (key: string, categoryId: string, name: string, nameNe: string, code: 'FOOD' | 'BEV', price: string, minutes: number, isVeg: boolean, description = '') => {
    menu[key] = await call(createMenuItem, { categoryId, name, nameNe, description, chargeCodeId: codes[code], price, avgPrepMinutes: minutes, isVeg, sort: Object.keys(menu).length }).then(d => d.id as string);
  };
  await item('dalbhat', nepali, 'Dal Bhat Set (veg)', 'दाल भात सेट (शाकाहारी)', 'FOOD', '650', 25, true, 'Rice, dal, seasonal vegetables, achar and papad');
  await item('dalbhatChicken', nepali, 'Dal Bhat Set (chicken)', 'दाल भात सेट (कुखुरा)', 'FOOD', '850', 30, false);
  await item('momo', nepali, 'Chicken Momo', 'कुखुराको म:म', 'FOOD', '450', 20, false, '10 pieces, with tomato achar');
  await item('vegMomo', nepali, 'Veg Momo', 'तरकारी म:म', 'FOOD', '380', 20, true);
  await item('thukpa', nepali, 'Thukpa', 'थुक्पा', 'FOOD', '400', 15, false);
  await item('choila', nepali, 'Buff Choila', 'बफ छोइला', 'FOOD', '550', 15, false);
  await item('selroti', nepali, 'Sel Roti with Aloo Achar', 'सेल रोटी र आलु अचार', 'FOOD', '250', 10, true);
  await item('sandwich', continental, 'Club Sandwich', 'क्लब स्यान्डविच', 'FOOD', '550', 15, false);
  await item('pasta', continental, 'Pasta Arrabbiata', 'पास्ता', 'FOOD', '600', 20, true);
  await item('omelette', continental, 'Masala Omelette with Toast', 'मसला अम्लेट र टोस्ट', 'FOOD', '350', 10, false);
  await item('tea', drinks, 'Masala Tea', 'मसला चिया', 'BEV', '120', 5, true);
  await item('coffee', drinks, 'Coffee', 'कफी', 'BEV', '180', 5, true);
  await item('lassi', drinks, 'Sweet Lassi', 'मीठो लस्सी', 'BEV', '220', 5, true);
  await item('water', drinks, 'Mineral Water', 'मिनरल पानी', 'BEV', '80', 1, true);
  await item('lunchBuffet', banquet, 'Wedding Lunch Buffet', 'विवाह दिउँसोको बुफे', 'FOOD', '1500', 0, true, 'Pulao, dal, paneer, two vegetables, salad, achar, kheer');
  await item('dinnerBuffet', banquet, 'Wedding Dinner Buffet', 'विवाह बेलुकीको बुफे', 'FOOD', '1800', 0, false, 'Pulao, mutton curry, chicken, paneer, two vegetables, salad, sweets');
  await item('workingLunch', banquet, 'Working Lunch', 'कामकाजी खाना', 'FOOD', '900', 0, true, 'Dal bhat set for meetings and trainings');
  await item('workingLunchChicken', banquet, 'Working Lunch (chicken)', 'कामकाजी खाना (कुखुरा)', 'FOOD', '1050', 0, false, 'Dal bhat set with chicken curry');
  await item('teaSnacks', banquet, 'Tea & Snacks', 'चिया र खाजा', 'FOOD', '300', 0, true, 'Masala tea, samosa and biscuits');
  console.log('menu ready');

  // Guests
  const guests: Record<string, string> = {};
  const guestRows: [string, string, string, string, string][] = [
    // key, first, last, nationality, phone
    ['becker', 'Lukas', 'Becker', 'DE', '+49 151 2345 6789'],
    ['mitchell', 'Sarah', 'Mitchell', 'GB', '+44 7700 900123'],
    ['mehta', 'Rohan', 'Mehta', 'IN', '+91 98765 43210'],
    ['adhikari', 'Rajesh', 'Adhikari', 'NP', '9801000101'],
    ['sharma', 'Anita', 'Sharma', 'NP', '9801000102'],
    ['gurung', 'Pemba', 'Gurung', 'NP', '9801000103'],
    ['tamang', 'Nima', 'Tamang', 'NP', '9801000104'],
    ['shrestha', 'Sunil', 'Shrestha', 'NP', '9801000105'],
    ['rai', 'Kamala', 'Rai', 'NP', '9801000106'],
    ['magar', 'Dil', 'Magar', 'NP', '9801000107'],
    ['karki', 'Bishnu', 'Karki', 'NP', '9801000108'],
    ['bhandari', 'Sabina', 'Bhandari', 'NP', '9801000109'],
    ['poudel', 'Hari', 'Poudel', 'NP', '9801000110'],
    ['joshi', 'Manisha', 'Joshi', 'NP', '9801000111'],
    ['khadka', 'Ramesh', 'Khadka', 'NP', '9801000112'],
    ['basnet', 'Anju', 'Basnet', 'NP', '9801000113'],
    ['singh', 'Arjun', 'Singh', 'IN', '+91 98110 22334'],
    ['iyer', 'Lakshmi', 'Iyer', 'IN', '+91 98450 11223'],
    ['patel', 'Kiran', 'Patel', 'IN', '+91 99250 33445'],
    ['smith', 'James', 'Smith', 'US', '+1 415 555 0134'],
    ['johnson', 'Emily', 'Johnson', 'US', '+1 212 555 0187'],
    ['brown', 'Oliver', 'Brown', 'AU', '+61 412 345 678'],
    ['wilson', 'Grace', 'Wilson', 'AU', '+61 423 456 789'],
    ['dubois', 'Camille', 'Dubois', 'FR', '+33 6 12 34 56 78'],
    ['martin', 'Lucas', 'Martin', 'FR', '+33 6 98 76 54 32'],
    ['muller', 'Anna', 'Müller', 'DE', '+49 160 9876 5432'],
    ['tanaka', 'Haruto', 'Tanaka', 'JP', '+81 90 1234 5678'],
    ['sato', 'Yui', 'Sato', 'JP', '+81 80 2345 6789'],
    ['wang', 'Li', 'Wang', 'CN', '+86 138 0013 8000'],
    ['chen', 'Mei', 'Chen', 'CN', '+86 139 1234 5678'],
    ['kim', 'Minji', 'Kim', 'KR', '+82 10 2345 6789'],
    ['park', 'Jiho', 'Park', 'KR', '+82 10 9876 5432'],
    ['rossi', 'Marco', 'Rossi', 'IT', '+39 347 123 4567'],
    ['devries', 'Sanne', 'de Vries', 'NL', '+31 6 12345678'],
    ['nilsson', 'Erik', 'Nilsson', 'SE', '+46 70 123 45 67'],
    ['oconnor', 'Aoife', 'O\'Connor', 'IE', '+353 85 123 4567'],
    ['lama', 'Tashi', 'Lama', 'NP', '9801000114'],
    ['thakuri', 'Prabin', 'Thakuri', 'NP', '9801000115'],
    ['koirala', 'Sushma', 'Koirala', 'NP', '9801000116'],
    ['ghimire', 'Bibek', 'Ghimire', 'NP', '9801000117'],
    ['acharya', 'Nirmala', 'Acharya', 'NP', '9801000118'],
    ['bista', 'Kiran', 'Bista', 'NP', '9801000119'],
    ['kc', 'Rojina', 'KC', 'NP', '9801000120'],
    ['dahal', 'Suresh', 'Dahal', 'NP', '9801000121'],
  ];
  as('anil');
  for (const [key, firstName, lastName, nationality, phone] of guestRows) {
    guests[key] = await call(createGuest, {
      firstName,
      lastName,
      email: '',
      phone,
      phoneCountry: nationality,
      nationality,
      idDocType: '',
      dob: '',
      address: { line: '', city: '', country: '' },
      company: '',
      notes: '',
      vip: key === 'mitchell',
      marketingConsent: false,
      ignoreDuplicates: true,
    }, `createGuest ${key}`).then(d => d.id as string);
  }
  console.log(`${guestRows.length} guests`);

  // The stays. [guest, type, room, arrival day, departure day, plan, source, payment at check-in]
  type Stay = { guest: string; type: keyof typeof types; room: string | null; arrive: number; leave: number; plan: keyof typeof plans; source: 'phone' | 'email' | 'direct' | 'walk_in'; ota?: boolean; noShow?: boolean };
  const S = (guest: string, type: keyof typeof types, roomNo: string | null, arrive: number, leave: number, plan: keyof typeof plans = 'BB', source: Stay['source'] = 'phone', extra: Partial<Stay> = {}): Stay => ({ guest, type, room: roomNo, arrive, leave, plan, source, ...extra });
  const stays: Stay[] = [
    // 26 in all four nights
    S('sharma', 'STD', '101', 0, 4),
    S('gurung', 'STD', '102', 0, 4, 'BAR'),
    S('tamang', 'STD', '103', 0, 4),
    S('shrestha', 'STD', '104', 0, 4, 'BAR', 'direct'),
    S('rai', 'STD', '105', 0, 4),
    S('magar', 'STD', '106', 0, 4, 'BAR'),
    S('karki', 'STD', '107', 0, 4),
    S('bhandari', 'STD', '109', 0, 4, 'BAR', 'email'),
    S('singh', 'DLX', '201', 0, 4),
    S('iyer', 'DLX', '202', 0, 4, 'BB', 'email'),
    S('patel', 'DLX', '203', 0, 4),
    S('smith', 'DLX', '205', 0, 4, 'BB', 'email'),
    S('johnson', 'DLX', '206', 0, 4, 'BB', 'email'),
    S('brown', 'DLX', '207', 0, 4),
    S('wilson', 'DLX', '208', 0, 4),
    S('dubois', 'DLX', '209', 0, 4, 'BB', 'direct'),
    S('martin', 'DLX', '210', 0, 4, 'BB', 'direct'),
    S('muller', 'PRM', '301', 0, 4, 'BB', 'email'),
    S('tanaka', 'PRM', '302', 0, 4),
    S('sato', 'PRM', '303', 0, 4),
    S('wang', 'PRM', '304', 0, 4, 'BB', 'email'),
    S('chen', 'PRM', '305', 0, 4, 'BB', 'email'),
    S('kim', 'PRM', '306', 0, 4),
    S('park', 'PRM', '307', 0, 4),
    S('rossi', 'SUI', '401', 0, 4, 'BB', 'direct'),
    S('devries', 'SUI', '402', 0, 4, 'BB', 'email'),
    // Two nights' guests who left on the 29th: 108 stays dirty for Episode 1
    S('poudel', 'STD', '108', 0, 1, 'BAR', 'walk_in'),
    S('joshi', 'STD', '110', 0, 1, 'BAR'),
    // From the 29th
    S('nilsson', 'DLX', '211', 1, 4, 'BB', 'email'),
    S('oconnor', 'DLX', '212', 1, 4, 'BB', 'email'),
    S('mitchell', 'PRM', '311', 1, 4, 'BB', 'direct'),
    S('lama', 'PRM', '312', 1, 4),
    S('thakuri', 'DLX', '213', 1, 3, 'BAR'),
    S('koirala', 'DLX', '214', 1, 3, 'BAR'),
    // Due out on the 31st and still here at night audit
    S('mehta', 'PRM', '308', 1, 3, 'BB', 'phone'),
    // From the 30th
    S('ghimire', 'PRM', '309', 2, 5, 'BAR'),
    // Tonight's arrivals: the Beckers' online booking in 204, two more, and one who never comes
    S('becker', 'DLX', '204', 3, 5, 'BB', 'direct', { ota: true }),
    S('acharya', 'PRM', '310', 3, 4, 'BAR'),
    S('bista', 'SUI', '403', 3, 6, 'BB', 'email'),
    S('adhikari', 'DLX', null, 3, 5, 'BAR', 'phone', { noShow: true }),
  ];

  as('anil');
  const ids: string[] = [];
  for (const s of stays) {
    const booked = await call(createReservation, {
      guestId: guests[s.guest],
      roomTypeId: types[s.type],
      ratePlanId: plans[s.plan],
      arrival: day(s.arrive),
      departure: day(s.leave),
      adults: 2,
      children: 0,
      source: s.source,
      guarantee: 'none',
      specialRequests: s.guest === 'becker' ? 'Honeymoon, a quiet room please' : '',
      override: null,
    }, `createReservation ${s.guest}`);
    ids.push(booked.id);
    if (s.ota) {
      await system(tx => tx.update(reservation).set({ source: 'ota', channel: 'Booking.com', channelRef: '4128793356' }).where(eq(reservation.id, booked.id)));
    }
    if (s.room) {
      await call(assignRoom, { reservationId: booked.id, roomId: rooms[s.room], from: null }, `assignRoom ${s.guest}`);
    }
  }
  console.log(`${stays.length} reservations`);

  const methods = ['cash', 'card_terminal', 'other', 'bank'] as const;
  const pay = async (folioId: string, amount: bigint, i: number) => {
    if (amount <= 0n) {
      return;
    }
    const method = methods[i % methods.length]!;
    await call(recordPayment, {
      folioId,
      method,
      amount: rupees(amount),
      currency: 'NPR',
      fxRate: '',
      reference: method === 'other' ? 'Fonepay QR' : method === 'bank' ? 'NIC Asia transfer' : '',
      cardLast4: method === 'card_terminal' ? String(4000 + i).slice(-4) : '',
    }, 'recordPayment');
  };

  const arrivals = async (n: number) => {
    as('anil');
    for (const [i, s] of stays.entries()) {
      if (s.arrive !== n || s.noShow) {
        continue;
      }
      const id = ids[i]!;
      await call(checkIn, { reservationId: id, version: (await stay(id)).version, roomId: rooms[s.room!], ...registration(s.source === 'walk_in' ? 'Business' : 'Holiday', 'Kathmandu', 'Pokhara') }, `checkIn ${s.guest}`);
      // A deposit at the desk for every other guest
      if (i % 2 === 0) {
        await pay(await guestFolio(id), BigInt(1000_00 + (i % 3) * 500_00), i);
      }
    }
  };

  const departures = async (n: number, keep: string[] = []) => {
    as('anil');
    for (const [i, s] of stays.entries()) {
      if (s.leave !== n || s.noShow || keep.includes(s.guest)) {
        continue;
      }
      const id = ids[i]!;
      const folioId = await guestFolio(id);
      await pay(folioId, await balanceOf(folioId), i + 1);
      await call(issueInvoice, { folioId, buyerName: '', buyerPan: '' }, `issueInvoice ${s.guest}`);
      await call(checkOut, { reservationId: id, version: (await stay(id)).version, settleWithBalance: false }, `checkOut ${s.guest}`);
    }
  };

  const reservationOf = (guest: string) => ids[stays.findIndex(s => s.guest === guest)]!;

  const roomService = async (guest: string, items: [string, number][], note = '') => {
    as('anil');
    const placed = await call(placeKitchenOrder, { reservationId: reservationOf(guest), items: items.map(([key, quantity]) => ({ menuItemId: menu[key], quantity, note: '' })), note }, 'placeKitchenOrder');
    as('dipak');
    await call(startKitchenOrder, { orderId: placed.id });
    await call(markKitchenOrderReady, { orderId: placed.id });
    as('suman');
    await call(deliverKitchenOrder, { orderId: placed.id });
  };

  const laundry = async (guest: string, amount: string, description: string) => {
    as('anil');
    await call(postCharge, { folioId: await guestFolio(reservationOf(guest)), chargeCodeId: codes.LAUNDRY, quantity: 1, unitPrice: amount, taxInclusive: false, description }, 'postCharge laundry');
  };

  // 28 December
  console.log(`day ${D0}`);
  await arrivals(0);
  await roomService('tanaka', [['momo', 2], ['tea', 2]]);
  await roomService('rossi', [['dalbhatChicken', 2], ['lassi', 2]]);
  await nightAudit();

  // 29 December
  console.log(`day ${day(1)}`);
  await departures(1);
  await arrivals(1);
  await roomService('singh', [['dalbhat', 2], ['coffee', 2]]);
  await roomService('muller', [['sandwich', 1], ['water', 2]]);
  await laundry('smith', '600', 'Laundry: 4 shirts, 2 trousers');
  await nightAudit();

  // 30 December
  console.log(`day ${day(2)}`);
  await arrivals(2);
  await roomService('mitchell', [['dalbhatChicken', 1], ['tea', 1]], 'Dinner, room 311');
  await laundry('mitchell', '450', 'Laundry: 3 pieces');
  await roomService('kim', [['thukpa', 2], ['vegMomo', 1]]);
  await roomService('devries', [['pasta', 2], ['lassi', 2]]);
  await nightAudit();

  // 31 December, the evening Episode 3 is recorded: Rohan Mehta (308) hasn't checked out yet
  console.log(`day ${D3}`);
  await departures(3, ['mehta']);
  await arrivals(3);
  await roomService('becker', [['selroti', 2], ['tea', 2]], 'Welcome snack');
  await roomService('mitchell', [['omelette', 1], ['coffee', 1]]);
  await roomService('rossi', [['choila', 1], ['momo', 2], ['water', 2]]);
  await laundry('wang', '750', 'Laundry: 5 pieces, express');
  // A few in-house guests pay something today, so the day has payments of every kind
  for (const [i, guest] of ['singh', 'johnson', 'rossi', 'tanaka', 'nilsson', 'lama'].entries()) {
    await pay(await guestFolio(reservationOf(guest)), BigInt(3000_00 + i * 500_00), i);
  }
  // The café sale nobody has settled yet
  as('anil');
  const cafe = await call(createHouseAccount, { payeeName: 'Walk-in café', payeePan: null });
  await call(postCharge, { folioId: cafe.id, chargeCodeId: codes.FOOD, quantity: 2, unitPrice: '450', taxInclusive: false, description: 'Chicken momo, walk-in table' }, 'postCharge cafe');
  await call(postCharge, { folioId: cafe.id, chargeCodeId: codes.BEV, quantity: 2, unitPrice: '120', taxInclusive: false, description: 'Masala tea, walk-in table' }, 'postCharge cafe tea');

  // Halls and events (Episode 4)
  as('thapa');
  const everest = await call(createVenue, { category: 'banquet_hall', equipment: [], name: 'Everest Hall', nameNe: 'एभरेस्ट हल', capacities: { banquet: 300, theatre: 400, classroom: 120, cocktail: 350 }, halfDay: '40000', fullDay: '70000', evening: '60000', sort: 1 }).then(d => d.id as string);
  const annapurna = await call(createVenue, { category: 'meeting_room', equipment: [], name: 'Annapurna Room', nameNe: 'अन्नपूर्ण कक्ष', capacities: { boardroom: 16, classroom: 24, u_shape: 18, theatre: 30 }, halfDay: '6000', fullDay: '10000', evening: '', sort: 2 }).then(d => d.id as string);
  await call(createVenue, { category: 'outdoor', equipment: [], name: 'Rooftop Garden', nameNe: 'छतको बगैँचा', capacities: { cocktail: 120, banquet: 80 }, halfDay: '', fullDay: '', evening: '25000', sort: 3 });
  const bookEvent = async (input: object) => {
    const made = await call(createEvent, input, 'createEvent');
    const [row] = await system(tx => tx.select({ version: event.version }).from(event).where(eq(event.id, made.id)));
    await call(setEventStatus, { id: made.id, version: row!.version, status: 'confirmed' }, 'confirm event');
    return made.id as string;
  };
  const eventBase = { companyAccountId: null, contactEmail: '', notes: '', specialRequests: '', discount: null, freeCancelUntil: null, cancelFee: null };
  await bookEvent({
    ...eventBase,
    name: 'Sharma–Karki Wedding Reception',
    type: 'wedding',
    organiserName: 'Sharma family',
    organiserPan: null,
    contactName: 'Gopal Sharma',
    contactPhone: '9801000201',
    days: [{ date: '2027-02-13', expected: 280, guaranteed: 250, actual: null, sessions: [{ venueId: everest, slot: 'evening', start: '17:00', end: '22:00', layout: 'banquet', price: '60000' }], meals: [{ menuItemId: menu.dinnerBuffet, time: '19:30', plates: 250, note: '' }] }],
    lines: [],
  });
  const trainingDays = ['2027-01-11', '2027-01-12', '2027-01-13'];
  await bookEvent({
    ...eventBase,
    name: 'Community Health Training',
    type: 'training',
    organiserName: 'Sahayog Nepal',
    organiserPan: '602345678',
    contactName: 'Sita Sharma',
    contactPhone: '9801000202',
    days: trainingDays.map(date => ({ date, expected: 22, guaranteed: 20, actual: null, sessions: [{ venueId: annapurna, slot: 'full_day', start: '09:00', end: '17:00', layout: 'classroom', price: '10000' }], meals: [{ menuItemId: menu.workingLunch, time: '13:00', plates: 20, note: '' }] })),
    lines: [
      { kind: 'package', description: 'Tea & snacks, twice a day', chargeCodeId: codes.FOOD, quantity: 1, price: '500', dates: trainingDays.slice(0, 2), discount: null },
      { kind: 'package', description: 'Tea & snacks, closing day', chargeCodeId: codes.FOOD, quantity: 1, price: '300', dates: trainingDays.slice(2), discount: null },
      { kind: 'extra', description: 'Projector and screen', chargeCodeId: codes.MISC, quantity: 1, price: '1500', dates: [], discount: null },
    ],
  });

  // A trekking group holding six deluxe rooms in January
  await call(createGroupBlock, {
    name: 'Himalayan Trails trekking group',
    ratePlanId: plans.BB,
    arrival: '2027-01-20',
    departure: '2027-01-23',
    releaseDate: '2027-01-10',
    contactName: 'Ang Dorje Sherpa',
    contactEmail: '',
    contactPhone: '9801000203',
    notes: 'Back from the Everest region; late breakfast on the 21st',
    rooms: [{ roomTypeId: types.DLX, rate: '3000', counts: [6, 6, 6] }],
  }, 'createGroupBlock');

  // Episode 2: a travel agency's two-day training, its rooms held as a block and linked to the event
  const agencyDays = [day(12), day(13)];
  const agencyBlock = await call(createGroupBlock, {
    name: 'Ghumfir Travels training group',
    ratePlanId: plans.BB,
    arrival: agencyDays[0],
    departure: day(14),
    releaseDate: day(9),
    contactName: 'Ramesh Karki',
    contactEmail: '',
    contactPhone: '9801000204',
    notes: 'Leadership training, 40 people; the agency pays rooms, hall and meals',
    rooms: [{ roomTypeId: types.STD, rate: '2800', counts: [10, 10] }, { roomTypeId: types.DLX, rate: '3200', counts: [10, 10] }],
  }, 'createGroupBlock agency');
  const trainees = ['Anita Rai', 'Bishnu Gurung', 'Chandra Thapa', 'Deepa Magar', 'Ganesh Bhandari', 'Hema Tamang', 'Ishwor Khadka', 'Januka Basnet', 'Kiran Shahi', 'Laxmi Pun', 'Manoj Yadav', 'Nirmala Joshi', 'Prakash Oli', 'Rita Chaudhary', 'Suman Karki', 'Tika Ale'];
  for (const [i, name] of trainees.entries()) {
    const [firstName, lastName] = name.split(' ');
    const guestId = await call(createGuest, { firstName, lastName, email: '', phone: `98010${String(3000 + i)}`, phoneCountry: 'NP', nationality: 'NP', idDocType: '', dob: '', address: { line: '', city: '', country: '' }, company: 'Ghumfir Travels', notes: '', vip: false, marketingConsent: false, ignoreDuplicates: true }, `createGuest trainee ${i}`).then(d => d.id as string);
    await call(pickUpReservation, { blockId: agencyBlock.id, guestId, roomTypeId: i % 2 === 0 ? types.STD : types.DLX, arrival: agencyDays[0], departure: day(14), adults: 2, children: 0, source: 'phone', guarantee: 'company', specialRequests: null }, `pickUp ${i}`);
  }
  const agencyEvent = await bookEvent({
    ...eventBase,
    name: 'Leadership Training',
    type: 'training',
    organiserName: 'Ghumfir Travels',
    organiserPan: '609876543',
    contactName: 'Ramesh Karki',
    contactPhone: '9801000204',
    days: agencyDays.map(date => ({
      date,
      expected: 40,
      guaranteed: 40,
      actual: null,
      sessions: [{ venueId: everest, slot: 'full_day', start: '09:00', end: '17:00', layout: 'classroom', price: '70000' }],
      meals: [
        { menuItemId: menu.workingLunch, time: '13:00', plates: 15, note: 'Vegetarian' },
        { menuItemId: menu.workingLunchChicken, time: '13:00', plates: 25, note: 'Chicken' },
      ],
    })),
    lines: [
      { kind: 'package', description: 'Tea & snacks, 11:00 and 15:30', chargeCodeId: codes.FOOD, quantity: 1, price: '600', dates: agencyDays, discount: null },
      { kind: 'extra', description: 'Projector, screen and sound', chargeCodeId: codes.MISC, quantity: 1, price: '2500', dates: [], discount: null },
    ],
  });
  await call(linkEventGroup, { id: agencyEvent, groupBlockId: agencyBlock.id }, 'linkEventGroup');

  // Where tonight stands
  const tonight = await system(tx => tx.select({ id: reservation.id, status: reservation.status }).from(reservation).where(and(eq(reservation.propertyId, propertyId), inArray(reservation.status, ['checked_in']))));
  console.log(`tonight: ${tonight.length} checked in (Rohan Mehta in 308 is due out); business date ${D3}`);

  expect(tonight.length).toBe(35);
});
