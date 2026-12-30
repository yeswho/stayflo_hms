import type { TestDb } from '@tests/support/db';
import type { DbExecutor, TenantScope } from '@/server/tx';
import { createTestDb } from '@tests/support/db';
import { and, eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedAccounting } from '@/features/accounting';
import { transferToCityLedger } from '@/features/city-ledger/actions';
import { closeEvent, createEvent, createVenue, setEventStatus, updateEvent, updateEventSettings } from '@/features/events/actions';
import { lineDrafts, mealDrafts, NO_DISCOUNT, previewInput } from '@/features/events/components/drafts';
import { bill as billOf, postingPlan, taxesOf } from '@/features/events/eventBilling';
import { getEvent, getEventFormOptions, getEventQuotation } from '@/features/events/queries';
import { recordPayment } from '@/features/folio/actions';
import { getOrderMenu } from '@/features/restaurant/queries';
import { arItem, auditLog, chargeCode, companyAccount, event, folio, folioPosting, invoice, menuCategory, menuItem, organization, orgMember, property, propertyMember } from '@/models/Schema';
import { requireTenant } from '@/server/tenant';
import { systemTransaction, tenantTransaction } from '@/server/tx';
import { addDays } from '@/utils/BusinessDate';
import { toDecimalString } from '@/utils/money';

// What an event charges, end to end (Unit 14.3, FR-27.2, FR-27.3): the estimate, the front desk discount
// limit, an advance on the event's own account, closing on the real headcount (posted once), invoicing and
// billing the organiser on credit, a late cancellation's fee, and catering items kept off room service.
// A Nepal property: service charge 10 %, then VAT 13 % (a cancellation fee carries VAT only).

const h = vi.hoisted(() => ({
  testDb: undefined as TestDb | undefined,
  session: {} as Record<string, unknown>,
}));

vi.mock('@clerk/nextjs/server', () => ({ auth: async () => h.session }));
vi.mock('@sentry/nextjs', () => ({ captureException: vi.fn() }));
vi.mock('@/server/db', () => ({
  withTenant: <T>(scope: TenantScope, fn: (tx: DbExecutor) => Promise<T>) => tenantTransaction(h.testDb!.db, scope, fn),
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => systemTransaction(h.testDb!.db, fn),
}));

const ORG = 'org_himalaya';
const TODAY = '2026-12-07';
const day = (n: number) => addDays(TODAY, n);
type Result = { ok: boolean; data?: any; error?: any };

describe('event charges, closing and cancelling (Unit 14.3)', () => {
  const db = () => h.testDb!.db;
  const ids = { pokhara: '', everest: '', company: '', lunch: '', momo: '', food: '' };
  const as = (userId: string) => {
    h.session = { userId, orgId: ORG, orgRole: 'org:member' };
  };
  const call = (fn: unknown, input: object) =>
    (fn as (c: object) => Promise<Result>)({ propertySlug: 'pokhara', propertyId: ids.pokhara, idempotencyKey: crypto.randomUUID(), input });
  const ctx = () => requireTenant('pokhara');
  const setBusinessDate = (date: string) => systemTransaction(db(), tx => tx.update(property).set({ currentBusinessDate: date }).where(eq(property.id, ids.pokhara)));
  const version = async (id: string) => (await db().select({ version: event.version }).from(event).where(eq(event.id, id)))[0]!.version;

  /** A two-day NGO training: the hall each day, lunch for 50 each day, a package of two tea breaks and a projector. */
  const training = (extra: object = {}) => ({
    name: 'Training by NGO X',
    type: 'training',
    companyAccountId: null,
    organiserName: 'NGO X',
    organiserPan: '602345678',
    contactName: 'Sita Sharma',
    contactPhone: '',
    contactEmail: '',
    notes: '',
    specialRequests: '',
    days: [day(10), day(11)].map(date => ({
      date,
      expected: 55,
      guaranteed: 50,
      actual: null,
      sessions: [{ venueId: ids.everest, slot: 'full_day', start: '09:00', end: '17:00', layout: 'classroom', price: '20000' }],
      meals: [{ menuItemId: ids.lunch, time: '12:30', plates: 50, note: '' }],
    })),
    lines: [
      { kind: 'package', description: 'Two tea breaks', chargeCodeId: ids.food, quantity: 1, price: '300', dates: [day(10), day(11)], discount: null },
      { kind: 'extra', description: 'Projector', chargeCodeId: ids.food, quantity: 1, price: '2000', dates: [], discount: null },
    ],
    discount: null,
    freeCancelUntil: null,
    cancelFee: null,
    ...extra,
  });
  const book = async (extra: object = {}) => {
    const result = await call(createEvent, training(extra));

    expect(result.ok, JSON.stringify(result.error)).toBe(true);

    return result.data as { id: string; eventNo: number; version: number };
  };
  const status = async (id: string, change: object) => call(setEventStatus, { id, version: await version(id), ...change });
  const postings = (folioId: string) => db().select().from(folioPosting).where(eq(folioPosting.folioId, folioId));
  const balance = async (folioId: string) => (await postings(folioId)).reduce((sum, p) => sum + p.amountMinor, 0n);
  const pay = (folioId: string, amount: string) => call(recordPayment, { folioId, method: 'cash', amount, currency: 'NPR', fxRate: '', reference: '', cardLast4: '' });

  beforeAll(async () => {
    h.testDb = await createTestDb();
  });

  beforeEach(async () => {
    await h.testDb!.resetDb();
    await systemTransaction(db(), async (tx) => {
      await tx.insert(organization).values({ id: ORG, name: 'Himalaya', clerkUpdatedAt: 1 });
      await tx.insert(orgMember).values(['user_fd', 'user_fom', 'user_gm'].map(userId => ({ orgId: ORG, userId, clerkRole: 'org:member', clerkMembershipId: `m_${userId}`, clerkCreatedAt: 0, clerkUpdatedAt: 0 })));
      const [p] = await tx.insert(property).values({ orgId: ORG, slug: 'pokhara', name: 'Hotel Pokhara', taxId: '601234567', address: { line1: 'Lakeside', city: 'Pokhara' }, currentBusinessDate: TODAY }).returning({ id: property.id });
      ids.pokhara = p!.id;
      const scope = { orgId: ORG, propertyId: ids.pokhara };
      await seedAccounting(tx, scope);
      await tx.insert(propertyMember).values([
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fd', role: 'front_desk', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_fom', role: 'front_office_manager', grantedBy: 'x' },
        { orgId: ORG, propertyId: ids.pokhara, userId: 'user_gm', role: 'general_manager', grantedBy: 'x' },
      ]);
      const [food] = await tx.select({ id: chargeCode.id }).from(chargeCode).where(and(eq(chargeCode.propertyId, ids.pokhara), eq(chargeCode.code, 'FOOD')));
      ids.food = food!.id;
      const [catering] = await tx.insert(menuCategory).values({ ...scope, name: 'Banquet', kind: 'catering' }).returning({ id: menuCategory.id });
      const [mains] = await tx.insert(menuCategory).values({ ...scope, name: 'Mains' }).returning({ id: menuCategory.id });
      const [lunch] = await tx.insert(menuItem).values({ ...scope, categoryId: catering!.id, name: 'Veg lunch buffet', chargeCodeId: ids.food, priceMinor: 1200_00n, currency: 'NPR', isVeg: true }).returning({ id: menuItem.id });
      const [momo] = await tx.insert(menuItem).values({ ...scope, categoryId: mains!.id, name: 'Chicken momo', chargeCodeId: ids.food, priceMinor: 450_00n, currency: 'NPR' }).returning({ id: menuItem.id });
      ids.lunch = lunch!.id;
      ids.momo = momo!.id;
      const [c] = await tx.insert(companyAccount).values({ ...scope, name: 'NGO X', taxId: '602345678', creditLimitMinor: 10_000_000_00n, createdBy: 'seed' }).returning({ id: companyAccount.id });
      ids.company = c!.id;
    });
    as('user_gm');
    const everest = await call(createVenue, { category: 'conference_hall', equipment: [], name: 'Everest Hall', nameNe: '', capacities: { theatre: 120, classroom: 60 }, halfDay: '12000', fullDay: '20000', evening: '', sort: 1 });
    ids.everest = everest.data.id;
    as('user_fd');
  });

  afterAll(async () => {
    await h.testDb?.close();
  });

  it('quotes a training with service charge and VAT, takes an advance, closes on the real headcount once and bills it', async () => {
    const booked = await book();
    const quoted = (await getEvent(await ctx(), booked.id))!;

    // Hall 2 × 20,000; lunch 100 plates × 1,200; tea breaks 100 person-days × 300; projector 2,000
    expect(quoted.billing).toMatchObject({ gross: '192000.00', discount: '0.00', net: '192000.00', uncoded: 0 });
    // Service charge 10 % on all, VAT 13 % on the charge and the service charge
    expect(quoted.billing.taxes).toEqual([
      { name: 'Service charge', rateBps: 1000, amount: '19200.00' },
      { name: 'VAT', rateBps: 1300, amount: '27456.00' },
    ]);
    expect(quoted.billing.total).toBe('238656.00');
    expect(quoted.account.folioId).not.toBeNull();

    // The form's live breakdown, from the same fields as typed, comes to the same total with its taxes
    const options = await getEventFormOptions(await ctx());
    const typed = quoted.fields.days.map(d => ({ date: d.date, guaranteed: String(d.guaranteed), actual: '', sessions: d.sessions, meals: mealDrafts(d.meals) }));
    const stored = new Map(quoted.fields.days.flatMap(d => d.meals.map(m => [`${d.date}|${m.menuItemId}`, { price: m.price, name: m.name }] as const)));
    const preview = billOf(previewInput(typed, lineDrafts(quoted.fields.lines), NO_DISCOUNT, options, 'NPR', stored));
    const live = taxesOf(postingPlan('preview', preview, { discount: d => d }), id => options.taxes[id] ?? [], 'NPR', TODAY);

    expect(toDecimalString(preview.netMinor + live.taxMinor, 'NPR')).toBe('238656.00');

    // The quotation prints the saved estimate, issued by the hotel on the business date
    expect(await getEventQuotation(await ctx(), booked.id)).toMatchObject({ event: { billing: { total: '238656.00' } }, seller: { taxIdKind: 'pan' }, issued: TODAY });

    // An advance is an ordinary payment on the event's account
    const folioId = quoted.account.folioId!;

    expect((await pay(folioId, '50000')).ok).toBe(true);
    expect((await getEvent(await ctx(), booked.id))!.account).toMatchObject({ paid: '50000.00', balance: '-50000.00' });
    expect((await status(booked.id, { status: 'confirmed' })).ok).toBe(true);

    // Not before its last day
    const detail = async () => (await getEvent(await ctx(), booked.id))!;
    const closing = async (actuals: number[], served: number[]) => {
      const now = await detail();
      const mealIds = now.fields.days.flatMap(d => d.meals.map(m => m.id));
      return call(closeEvent, { id: booked.id, version: now.version, days: now.fields.days.map((d, i) => ({ date: d.date, actual: actuals[i] })), meals: mealIds.map((id, i) => ({ id, served: served[i] })) });
    };

    expect(await closing([55, 40], [55, 40])).toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { status: ['not_over'] } } });

    await setBusinessDate(day(11));
    // 55 came on the first day, 40 on the second: billed 55 and 50 (the guarantee)
    const closed = await closing([55, 40], [55, 40]);

    expect(closed.ok, JSON.stringify(closed.error)).toBe(true);

    const after = await detail();

    expect(after.status).toBe('completed');
    // Lunch 105 plates, tea breaks 105 person-days: 40,000 + 126,000 + 31,500 + 2,000
    expect(after.billing.net).toBe('199500.00');

    const posted = (await postings(folioId)).filter(p => p.source === 'event');

    expect(posted.filter(p => p.kind === 'charge').map(p => [p.description, p.quantity, p.amountMinor])).toEqual(expect.arrayContaining([
      [`Everest Hall · ${day(10)}`, 1, 20_000_00n],
      [`Veg lunch buffet · ${day(10)}`, 55, 66_000_00n],
      [`Veg lunch buffet · ${day(11)}`, 50, 60_000_00n],
      ['Two tea breaks', 105, 31_500_00n],
      ['Projector', 1, 2000_00n],
    ]));
    // 199,500 + 19,950 service charge + 28,528.50 VAT, less the advance
    expect(await balance(folioId)).toBe(247_978_50n - 50_000_00n);

    // A second close posts nothing
    expect(await call(closeEvent, { id: booked.id, version: after.version, days: after.fields.days.map(d => ({ date: d.date, actual: 60 })), meals: after.fields.days.flatMap(d => d.meals.map(m => ({ id: m.id, served: 60 }))) }))
      .toMatchObject({ ok: false, error: { code: 'CONFLICT', fieldErrors: { status: ['completed'] } } });
    expect((await postings(folioId)).filter(p => p.source === 'event')).toHaveLength(posted.length);
    // Completed is fixed
    expect(await call(updateEvent, { id: booked.id, version: after.version, event: training() })).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });

    // Billed to the organiser on credit: the account is invoiced (with the organisation's PAN) and moved to the city ledger
    as('user_gm');
    const moved = await call(transferToCityLedger, { folioId, companyAccountId: ids.company });

    expect(moved.ok, JSON.stringify(moved.error)).toBe(true);

    const [bill] = await db().select().from(invoice).where(and(eq(invoice.folioId, folioId), eq(invoice.series, 'invoice')));

    expect(bill).toMatchObject({ buyerName: 'NGO X', buyerPan: '602345678' });
    expect(await db().select({ amount: arItem.amountMinor }).from(arItem).where(eq(arItem.companyAccountId, ids.company))).toEqual([{ amount: 197_978_50n }]);
  });

  it('caps front desk discounts at the property limit; a manager gives more, with a reason, audited', async () => {
    const twelve = { discount: { kind: 'percent', value: '12', reason: 'Repeat NGO client' } };

    expect(await call(createEvent, training(twelve))).toMatchObject({ ok: false, error: { code: 'FORBIDDEN', fieldErrors: { discount: ['over_limit'], limit: ['10'] } } });
    // Within the limit is fine
    expect((await call(createEvent, training({ discount: { kind: 'percent', value: '10', reason: 'Repeat NGO client' } }))).ok).toBe(true);
    // A line discount counts towards it too
    expect(await call(createEvent, training({ discount: { kind: 'percent', value: '10', reason: 'Repeat NGO client' }, lines: [{ kind: 'extra', description: 'Projector', chargeCodeId: ids.food, quantity: 1, price: '2000', dates: [], discount: { kind: 'amount', value: '2000', reason: 'Free projector' } }] })))
      .toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_fom');
    const given = await book(twelve);
    const [log] = await db().select().from(auditLog).where(and(eq(auditLog.entityId, given.id), eq(auditLog.action, 'event.create')));

    expect((log!.after as any).discount).toEqual({ kind: 'percent', value: '12', reason: 'Repeat NGO client' });
    expect((await getEvent(await ctx(), given.id))!.billing).toMatchObject({ gross: '192000.00', discount: '23040.00', net: '168960.00', overLimit: true });

    // The front desk can still change other things while the manager's discount stays as it was
    as('user_fd');

    expect((await call(updateEvent, { id: given.id, version: await version(given.id), event: training({ ...twelve, contactPhone: '9800000000' }) })).ok).toBe(true);
    expect(await call(updateEvent, { id: given.id, version: await version(given.id), event: training({ discount: { kind: 'percent', value: '15', reason: 'More' } }) }))
      .toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    // The limit is the property's to set
    expect(await call(updateEventSettings, { discountLimit: '15', freeCancelDays: 7, cancelFee: { kind: 'percent', value: '25' } })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    as('user_gm');

    expect((await call(updateEventSettings, { discountLimit: '15', freeCancelDays: 7, cancelFee: { kind: 'percent', value: '25' } })).ok).toBe(true);

    as('user_fd');

    expect((await call(updateEvent, { id: given.id, version: await version(given.id), event: training({ discount: { kind: 'percent', value: '15', reason: 'More' } }) })).ok).toBe(true);
  });

  it('charges nothing to cancel on or before the free date; after it the fee posts and the advance pays it', async () => {
    const early = await book({ freeCancelUntil: day(3) });

    expect((await getEvent(await ctx(), early.id))!.cancellation).toMatchObject({ freeUntil: day(3), isDefault: false, feeNow: '0.00' });
    expect((await status(early.id, { status: 'cancelled', reason: 'Funding fell through' })).ok).toBe(true);
    expect(await balance((await getEvent(await ctx(), early.id))!.account.folioId!)).toBe(0n);

    // The property default: 7 days before the first day (day 3), then 25 % of the estimate before tax
    const late = await book();
    const folioId = (await getEvent(await ctx(), late.id))!.account.folioId!;

    expect((await pay(folioId, '20000')).ok).toBe(true);

    await setBusinessDate(day(4));

    expect((await getEvent(await ctx(), late.id))!.cancellation).toMatchObject({ freeUntil: day(3), isDefault: true, feeNow: '48000.00' });

    // Waiving it needs a manager
    expect(await status(late.id, { status: 'cancelled', reason: 'Postponed', waiveFeeReason: 'Goodwill' })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });

    const cancelled = await status(late.id, { status: 'cancelled', reason: 'Postponed' });

    expect(cancelled.ok).toBe(true);
    // 48,000 + 13 % VAT, less the 20,000 advance
    expect(await balance(folioId)).toBe(54_240_00n - 20_000_00n);
    expect((await postings(folioId)).filter(p => p.source === 'event' && p.kind === 'charge').map(p => p.sourceRef)).toEqual([`event:${late.id}:cancel`]);

    // An amount fee, after the date, with an advance larger than it: the rest is the organiser's credit
    const fixed = await book({ cancelFee: { kind: 'amount', value: '15000' }, freeCancelUntil: day(3) });
    const fixedFolio = (await getEvent(await ctx(), fixed.id))!.account.folioId!;
    await pay(fixedFolio, '20000');

    expect((await status(fixed.id, { status: 'cancelled', reason: 'Postponed' })).ok).toBe(true);
    expect(await balance(fixedFolio)).toBe(16_950_00n - 20_000_00n);

    // A manager waives it, with a reason kept on the event
    const waived = await book();
    as('user_fom');

    expect((await status(waived.id, { status: 'cancelled', reason: 'Postponed', waiveFeeReason: 'Long-standing client' })).ok).toBe(true);
    expect((await getEvent(await ctx(), waived.id))!.cancellation.waivedReason).toBe('Long-standing client');
    expect(await balance((await getEvent(await ctx(), waived.id))!.account.folioId!)).toBe(0n);
  });

  it('keeps catering items off room service and room-service items off event meals', async () => {
    const menu = await getOrderMenu(await ctx());

    expect(menu.items.map(i => i.name)).toEqual(['Chicken momo']);
    expect(menu.categories.map(c => c.name)).toEqual(['Mains']);
    expect((await getEventFormOptions(await ctx())).catering.map(i => i.name)).toEqual(['Veg lunch buffet']);

    const refused = await call(createEvent, training({ days: [{ date: day(10), expected: 50, guaranteed: 50, actual: null, sessions: [{ venueId: ids.everest, slot: 'full_day', start: '09:00', end: '17:00', layout: 'classroom', price: '20000' }], meals: [{ menuItemId: ids.momo, time: '12:30', plates: 50, note: '' }] }], lines: [] }));

    expect(refused).toMatchObject({ ok: false, error: { code: 'VALIDATION_ERROR', fieldErrors: { 'days.0.meals.0.menuItemId': ['not_catering'] } } });
  });

  it('keeps a meal\'s price as planned when the menu price changes, and posts nothing before closing', async () => {
    const booked = await book();
    await systemTransaction(db(), tx => tx.update(menuItem).set({ priceMinor: 1500_00n }).where(eq(menuItem.id, ids.lunch)));

    expect((await call(updateEvent, { id: booked.id, version: await version(booked.id), event: training({ contactPhone: '9800000000' }) })).ok).toBe(true);

    const detail = (await getEvent(await ctx(), booked.id))!;

    expect(detail.fields.days.flatMap(d => d.meals.map(m => m.price))).toEqual(['1200.00', '1200.00']);
    expect(await db().select().from(folioPosting).where(like(folioPosting.sourceRef, 'event:%'))).toEqual([]);
    expect(await db().select({ name: folio.payeeName, pan: folio.payeePan }).from(folio).where(eq(folio.id, detail.account.folioId!))).toEqual([{ name: 'NGO X', pan: '602345678' }]);
  });
});
