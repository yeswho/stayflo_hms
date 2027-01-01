import type { TestDb } from '@tests/support/db';
import { createTestDb } from '@tests/support/db';
import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { account, apAllocation, arAllocation, arItem, arPayment, arWriteOff, auditLog, billCancellation, businessDay, cbmsSync, channelAriDirty, channelBooking, channelBookingRoom, channelConnection, channelMapping, channelSyncLog, chargeCode, companyAccount, confirmationSequence, dailyStat, emailLog, equipmentItem, event, eventAttendee, eventDay, eventLine, eventMeal, eventSequence, eventSession, eventSessionEquipment, eventSetting, folio, folioPosting, fxRate, groupBlock, groupBlockDeposit, groupBlockNight, groupBlockRoom, groupSetting, guest, guestAccessAttempt, hkTask, idempotencyKey, importBatch, importRow, importTemplate, invoice, invoicePosting, invoiceSequence, journalEntry, journalLine, kitchenOrder, kitchenOrderItem, kotSequence, maintenanceTicket, menuCategory, menuItem, nightAuditAck, nightAuditRun, nightAuditStep, organization, orgMember, partnerMember, payment, paymentGateway, paymentIntent, pricingRule, property, propertyMember, propertySecret, purchaseBill, purchaseBillLine, ratePlan, ratePlanAccount, ratePrice, rateRestriction, registration, reportExport, reservation, reservationNight, reservationVehicle, room, roomAssignment, roomQr, roomStatusLog, roomType, roomTypeInventory, routingRule, subscription, taxCode, taxRule, tdsType, vendor, vendorCredit, vendorPayment, venue, venueEquipment, website, websiteDomain, websiteMedia } from '@/models/Schema';
import { systemTransaction, tenantTransaction } from './tx';

// RLS backstop (ADR-004): queries run as stayflo_app see only the current org's rows,
// even when the code forgets its `where org_id = …` filter.

const ORG_A = 'org_a';
const ORG_B = 'org_b';

/** Postgres error code from a rejection, whether or not Drizzle wrapped it. */
async function pgCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
    return undefined;
  } catch (error) {
    const e = error as { code?: string; cause?: { code?: string } };
    return e.cause?.code ?? e.code;
  }
}

describe('tenant isolation with RLS', () => {
  let t: TestDb;
  let propertyB: string;

  const asTenant = <T>(orgId: string, fn: Parameters<typeof tenantTransaction<T>>[2]) =>
    tenantTransaction(t.db, { orgId }, fn);

  beforeAll(async () => {
    t = await createTestDb();
  });

  beforeEach(async () => {
    await t.resetDb();
    await systemTransaction(t.db, async (tx) => {
      await tx.insert(organization).values([
        { id: ORG_A, name: 'A', clerkUpdatedAt: 0 },
        { id: ORG_B, name: 'B', clerkUpdatedAt: 0 },
      ]);
      await tx.insert(orgMember).values([
        { orgId: ORG_A, userId: 'user_a', clerkMembershipId: 'm_a', clerkRole: 'org:admin', clerkCreatedAt: 0, clerkUpdatedAt: 0 },
        { orgId: ORG_B, userId: 'user_b', clerkMembershipId: 'm_b', clerkRole: 'org:admin', clerkCreatedAt: 0, clerkUpdatedAt: 0 },
      ]);
      const rows = await tx.insert(property).values([
        { orgId: ORG_A, slug: 'kathmandu', name: 'A Kathmandu', currentBusinessDate: '2026-12-07' },
        { orgId: ORG_B, slug: 'kathmandu', name: 'B Kathmandu', currentBusinessDate: '2026-12-07' },
      ]).returning({ id: property.id, orgId: property.orgId });
      propertyB = rows.find(r => r.orgId === ORG_B)!.id;
      await tx.insert(propertyMember).values([
        { orgId: ORG_A, propertyId: rows.find(r => r.orgId === ORG_A)!.id, userId: 'user_a', role: 'front_desk', grantedBy: 'user_a' },
        { orgId: ORG_B, propertyId: propertyB, userId: 'user_b', role: 'front_desk', grantedBy: 'user_b' },
      ]);
      await tx.insert(businessDay).values(rows.map(r => ({ orgId: r.orgId, propertyId: r.id, businessDate: '2026-12-07' })));
      const types = await tx.insert(roomType).values(rows.map(r => ({
        orgId: r.orgId,
        propertyId: r.id,
        code: 'DLX',
        name: `${r.orgId} Deluxe`,
        baseOccupancy: 2,
        maxOccupancy: 2,
        maxAdults: 2,
      }))).returning({ id: roomType.id, orgId: roomType.orgId, propertyId: roomType.propertyId });
      const rooms = await tx.insert(room).values(types.map(type => ({ orgId: type.orgId, propertyId: type.propertyId, roomTypeId: type.id, number: '101' }))).returning({ id: room.id, orgId: room.orgId, propertyId: room.propertyId });
      await tx.insert(roomAssignment).values(rooms.map(r => ({ orgId: r.orgId, propertyId: r.propertyId, roomId: r.id, kind: 'block' as const, blockType: 'out_of_service' as const, blockReason: 'Seed', startDate: '2026-12-07', endDate: '2026-12-08' })));
      await tx.insert(hkTask).values(rooms.map(r => ({ orgId: r.orgId, propertyId: r.propertyId, roomId: r.id, businessDate: '2026-12-07', type: 'stayover' as const })));
      const roomCharge = new Map<string, string>();
      for (const r of rows) {
        const [revenue] = await tx.insert(account).values({ orgId: r.orgId, propertyId: r.id, code: '4000', name: 'Room revenue', type: 'revenue' }).returning({ id: account.id });
        const [code] = await tx.insert(chargeCode).values({ orgId: r.orgId, propertyId: r.id, code: 'ROOM', name: 'Room', category: 'room', revenueAccountId: revenue!.id }).returning({ id: chargeCode.id });
        const [vat] = await tx.insert(taxCode).values({ orgId: r.orgId, propertyId: r.id, code: 'VAT', name: 'VAT', kind: 'percent', rateBps: 1300, accountId: revenue!.id }).returning({ id: taxCode.id });
        await tx.insert(taxRule).values({ orgId: r.orgId, propertyId: r.id, chargeCodeId: code!.id, taxCodeId: vat!.id });
        roomCharge.set(r.id, code!.id);
        const [entry] = await tx.insert(journalEntry).values({ orgId: r.orgId, propertyId: r.id, businessDate: '2026-12-07', source: 'folio_postings', memo: 'Seed', createdBy: 'seed' }).returning({ id: journalEntry.id });
        await tx.insert(journalLine).values([
          { orgId: r.orgId, propertyId: r.id, entryId: entry!.id, accountId: revenue!.id, debitMinor: 100n },
          { orgId: r.orgId, propertyId: r.id, entryId: entry!.id, accountId: revenue!.id, creditMinor: 100n },
        ]);
      }
      await tx.insert(maintenanceTicket).values(rooms.map(r => ({ orgId: r.orgId, propertyId: r.propertyId, roomId: r.id, title: 'Leaking tap', createdBy: 'seed' })));
      await tx.insert(roomStatusLog).values(rooms.map(r => ({ orgId: r.orgId, propertyId: r.propertyId, roomId: r.id, field: 'hk_status' as const, from: 'clean', to: 'dirty', by: 'seed' })));
      await tx.insert(roomTypeInventory).values(types.map(type => ({ orgId: type.orgId, propertyId: type.propertyId, roomTypeId: type.id, stayDate: '2026-12-07', physical: 1 })));
      const plans = await tx.insert(ratePlan).values(rows.map(r => ({ orgId: r.orgId, propertyId: r.id, code: 'BAR', name: 'Best available', cancellationPolicy: { type: 'non_refundable' as const } }))).returning({ id: ratePlan.id, propertyId: ratePlan.propertyId });
      await tx.insert(ratePrice).values(types.map(type => ({
        orgId: type.orgId,
        propertyId: type.propertyId,
        ratePlanId: plans.find(p => p.propertyId === type.propertyId)!.id,
        roomTypeId: type.id,
        stayDate: '2026-12-07',
        amountMinor: 5_000_00n,
      })));
      await tx.insert(rateRestriction).values(rows.map(r => ({ orgId: r.orgId, propertyId: r.id, stayDate: '2026-12-07', stopSell: true })));
      // Group consolidation (Unit 11.4): group-level rows, one org each
      await tx.insert(groupSetting).values([ORG_A, ORG_B].map(orgId => ({ orgId, reportingCurrency: 'NPR', updatedBy: 'seed' })));
      await tx.insert(fxRate).values([ORG_A, ORG_B].map(orgId => ({ orgId, rateDate: '2026-12-07', baseCurrency: 'INR', quoteCurrency: 'NPR', rate: '1.6', createdBy: 'seed' })));
      const guests = await tx.insert(guest).values([{ orgId: ORG_A, firstName: 'Asha', phone: '+9779800000000' }, { orgId: ORG_B, firstName: 'Bikash', phone: '+9779800000000' }]).returning({ id: guest.id, orgId: guest.orgId });
      // One reservation per org, with its night, folio window and confirmation sequence (Unit 2.2)
      for (const type of types) {
        const ratePlanId = plans.find(p => p.propertyId === type.propertyId)!.id;
        const [booked] = await tx.insert(reservation).values({
          orgId: type.orgId,
          propertyId: type.propertyId,
          confirmationNo: 'KAT-100001',
          guestId: guests.find(g => g.orgId === type.orgId)!.id,
          roomTypeId: type.id,
          ratePlanId,
          arrival: '2026-12-07',
          departure: '2026-12-08',
          adults: 1,
          source: 'phone',
        }).returning({ id: reservation.id });
        await tx.insert(reservationNight).values({ orgId: type.orgId, propertyId: type.propertyId, reservationId: booked!.id, stayDate: '2026-12-07', ratePlanId, amountMinor: 5_000_00n, quotedMinor: 5_000_00n, currency: 'NPR' });
        const [window] = await tx.insert(folio).values({ orgId: type.orgId, propertyId: type.propertyId, reservationId: booked!.id, payeeName: 'x' }).returning({ id: folio.id });
        await tx.insert(folioPosting).values({ orgId: type.orgId, propertyId: type.propertyId, folioId: window!.id, businessDate: '2026-12-07', kind: 'charge', chargeCodeId: roomCharge.get(type.propertyId)!, unitAmountMinor: 5_000_00n, amountMinor: 5_000_00n, currency: 'NPR', description: 'Room', createdBy: 'seed' });
        const [paid] = await tx.insert(folioPosting).values({ orgId: type.orgId, propertyId: type.propertyId, folioId: window!.id, businessDate: '2026-12-07', kind: 'payment', unitAmountMinor: 100n, amountMinor: -100n, currency: 'NPR', description: 'Payment · cash', source: 'payment', sourceRef: `seed-${type.orgId}`, createdBy: 'seed' }).returning({ id: folioPosting.id });
        await tx.insert(payment).values({ orgId: type.orgId, propertyId: type.propertyId, folioId: window!.id, kind: 'payment', method: 'cash', amountMinor: 100n, currency: 'NPR', postingId: paid!.id, businessDate: '2026-12-07', createdBy: 'seed' });
        const [billed] = await tx.insert(invoice).values({ orgId: type.orgId, propertyId: type.propertyId, series: 'invoice', fiscalYear: '2083/84', number: 1, folioId: window!.id, buyerName: 'x', seller: { name: 'Hotel', pan: null, address: null }, currency: 'NPR', lines: [], totals: { netMinor: '0', taxes: [], taxableMinor: '0', totalMinor: '0', paidMinor: '0', balanceMinor: '0' }, issuedBusinessDate: '2026-12-07', issuedBy: 'seed' }).returning({ id: invoice.id });
        await tx.insert(invoicePosting).values({ orgId: type.orgId, propertyId: type.propertyId, invoiceId: billed!.id, postingId: paid!.id });
        await tx.insert(invoiceSequence).values({ orgId: type.orgId, propertyId: type.propertyId, fiscalYear: '2083/84', series: 'invoice', nextNo: 2 });
        await tx.insert(cbmsSync).values({ orgId: type.orgId, propertyId: type.propertyId, invoiceId: billed!.id });
        // City ledger (Unit 11.3): an account, an item billed to it, a payment allocated to it and a write-off
        const [entry] = await tx.select({ id: journalEntry.id }).from(journalEntry).where(eq(journalEntry.propertyId, type.propertyId));
        const [ledgerAccount] = await tx.select({ id: account.id }).from(account).where(eq(account.propertyId, type.propertyId));
        const [company] = await tx.insert(companyAccount).values({ orgId: type.orgId, propertyId: type.propertyId, name: 'Everest Treks', createdBy: 'seed' }).returning({ id: companyAccount.id });
        const [owed] = await tx.insert(arItem).values({ orgId: type.orgId, propertyId: type.propertyId, companyAccountId: company!.id, folioId: window!.id, postingId: paid!.id, amountMinor: 100n, currency: 'NPR', businessDate: '2026-12-07', dueDate: '2027-01-06', description: 'x', createdBy: 'seed' }).returning({ id: arItem.id });
        const [settled] = await tx.insert(arPayment).values({ orgId: type.orgId, propertyId: type.propertyId, companyAccountId: company!.id, method: 'bank', amountMinor: 50n, currency: 'NPR', reference: 'r', businessDate: '2026-12-07', journalEntryId: entry!.id, createdBy: 'seed' }).returning({ id: arPayment.id });
        await tx.insert(arAllocation).values({ orgId: type.orgId, propertyId: type.propertyId, paymentId: settled!.id, itemId: owed!.id, amountMinor: 50n });
        await tx.insert(arWriteOff).values({ orgId: type.orgId, propertyId: type.propertyId, itemId: owed!.id, accountId: ledgerAccount!.id, amountMinor: 10n, reason: 'seed', businessDate: '2026-12-07', journalEntryId: entry!.id, createdBy: 'seed' });
        const [run] = await tx.insert(nightAuditRun).values({ orgId: type.orgId, propertyId: type.propertyId, businessDate: '2026-12-07', trigger: 'manual', startedBy: 'seed' }).returning({ id: nightAuditRun.id });
        await tx.insert(nightAuditStep).values({ orgId: type.orgId, propertyId: type.propertyId, runId: run!.id, step: 'no_shows' });
        await tx.insert(nightAuditAck).values({ orgId: type.orgId, propertyId: type.propertyId, businessDate: '2026-12-07', check: 'house_folio', itemId: window!.id, acknowledgedBy: 'seed' });
        await tx.insert(dailyStat).values({ orgId: type.orgId, propertyId: type.propertyId, businessDate: '2026-12-07', roomsAvailable: 1, roomsSold: 0, roomRevenueMinor: 0n, occupancyBps: 0, adrMinor: 0n, revparMinor: 0n, arrivals: 0, departures: 0, noShows: 0 });
        const [menuSection] = await tx.insert(menuCategory).values({ orgId: type.orgId, propertyId: type.propertyId, name: 'Mains' }).returning({ id: menuCategory.id });
        // The FK only pins the property; the service is what restricts menu items to fnb codes
        const [dish] = await tx.insert(menuItem).values({ orgId: type.orgId, propertyId: type.propertyId, categoryId: menuSection!.id, name: 'Momo', chargeCodeId: roomCharge.get(type.propertyId)!, priceMinor: 450_00n, currency: 'NPR' }).returning({ id: menuItem.id });
        await tx.insert(kotSequence).values({ orgId: type.orgId, propertyId: type.propertyId, businessDate: '2026-12-07', nextNo: 2 });
        const [ticket] = await tx.insert(kitchenOrder).values({ orgId: type.orgId, propertyId: type.propertyId, businessDate: '2026-12-07', kotNo: 1, roomId: rooms.find(r => r.propertyId === type.propertyId)!.id, reservationId: booked!.id, source: 'staff', guestName: 'x', placedBy: 'seed' }).returning({ id: kitchenOrder.id });
        await tx.insert(kitchenOrderItem).values({ orgId: type.orgId, propertyId: type.propertyId, orderId: ticket!.id, menuItemId: dish!.id, name: 'Momo', chargeCodeId: roomCharge.get(type.propertyId)!, unitPriceMinor: 450_00n, currency: 'NPR', quantity: 1 });
        await tx.insert(guestAccessAttempt).values({ orgId: type.orgId, propertyId: type.propertyId, roomId: rooms.find(r => r.propertyId === type.propertyId)!.id, ipHash: 'h', kind: 'verify', ok: false });
        await tx.insert(reportExport).values({ orgId: type.orgId, propertyId: type.propertyId, report: 'revenue', fromDate: '2026-12-07', toDate: '2026-12-07', format: 'csv', locale: 'en', requestedBy: 'seed' });
        const [batch] = await tx.insert(importBatch).values({ orgId: type.orgId, propertyId: type.propertyId, entity: 'rooms', fileKey: 'k', fileName: 'rooms.csv', fileFormat: 'csv', fileBytes: 10, createdBy: 'seed' }).returning({ id: importBatch.id });
        await tx.insert(importRow).values({ orgId: type.orgId, batchId: batch!.id, rowNo: 2, raw: ['101'] });
        await tx.insert(importTemplate).values({ orgId: type.orgId, entity: 'rooms', name: `Old PMS ${type.propertyId}`, mapping: { room_number: { column: 'Room' } }, createdBy: 'seed' });
        await tx.insert(paymentGateway).values({ orgId: type.orgId, propertyId: type.propertyId, provider: 'khalti', enabled: true, testMode: true, updatedBy: 'seed' });
        const [channel] = await tx.insert(channelConnection).values({ orgId: type.orgId, propertyId: type.propertyId, provider: 'fake', partnerPropertyId: `fake-${type.orgId}`, connectedBy: 'seed' }).returning({ id: channelConnection.id });
        await tx.insert(channelMapping).values({ orgId: type.orgId, propertyId: type.propertyId, connectionId: channel!.id, channelRoomCode: 'fake-dbl', roomTypeId: type.id, updatedBy: 'seed' });
        await tx.insert(channelAriDirty).values({ orgId: type.orgId, propertyId: type.propertyId, connectionId: channel!.id, roomTypeId: type.id, stayDate: '2026-12-07' });
        await tx.insert(channelSyncLog).values({ orgId: type.orgId, propertyId: type.propertyId, connectionId: channel!.id, startedAt: new Date(), durationMs: 5, dirtyRows: 1, items: 1 });
        await tx.insert(channelBooking).values({ orgId: type.orgId, propertyId: type.propertyId, connectionId: channel!.id, bookingId: 'b1', revisionId: 'r1', receivedAt: new Date(), payloadCiphertext: 'sealed', payloadKeyVersion: 1 });
        await tx.insert(channelBookingRoom).values({ orgId: type.orgId, propertyId: type.propertyId, connectionId: channel!.id, bookingId: 'b1', roomKey: 'r1', reservationId: booked!.id });
        await tx.insert(emailLog).values({ orgId: type.orgId, propertyId: type.propertyId, dedupeKey: 'booking_confirmed:x:confirmed', kind: 'booking_confirmed', recipient: 'guest@example.com', language: 'en', reservationId: booked!.id, provider: 'log', providerMessageId: 'log_1' });
        await tx.insert(website).values({ orgId: type.orgId, propertyId: type.propertyId, content: { version: 1 }, updatedBy: 'seed' });
        await tx.insert(websiteMedia).values({ orgId: type.orgId, propertyId: type.propertyId, largeKey: 'l', smallKey: 's', width: 2, height: 2, smallWidth: 1, smallHeight: 1, bytes: 10, createdBy: 'seed' });
        await tx.insert(websiteDomain).values({ orgId: type.orgId, propertyId: type.propertyId, hostname: `www.${type.orgId.replaceAll('_', '-')}.test`, token: 't', checkDeadline: new Date(), createdBy: 'seed' });
        await tx.insert(propertySecret).values({ orgId: type.orgId, propertyId: type.propertyId, name: 'khalti.credentials', ciphertext: 'sealed', keyVersion: 1, updatedBy: 'seed' });
        await tx.insert(paymentIntent).values({ orgId: type.orgId, propertyId: type.propertyId, folioId: window!.id, provider: 'khalti', amountMinor: 100n, currency: 'NPR', testMode: true, providerRef: `pidx-${type.orgId}`, createdBy: 'seed' });
        await tx.insert(routingRule).values({ orgId: type.orgId, propertyId: type.propertyId, reservationId: booked!.id, targetFolioId: window!.id, matchCategory: 'room', createdBy: 'seed' });
        await tx.insert(registration).values({ orgId: type.orgId, propertyId: type.propertyId, reservationId: booked!.id, guestIds: [guests.find(g => g.orgId === type.orgId)!.id] });
        // Vehicle details (Unit 14.1)
        await tx.insert(reservationVehicle).values({ orgId: type.orgId, propertyId: type.propertyId, reservationId: booked!.id, plate: 'BA 2 PA 1234', plateKey: 'BA2PA1234', createdBy: 'seed' });
        // Halls and events (Unit 14.2)
        const [hall] = await tx.insert(venue).values({ orgId: type.orgId, propertyId: type.propertyId, name: 'Everest Hall', capacities: { theatre: 100 }, currency: 'NPR' }).returning({ id: venue.id });
        await tx.insert(venueEquipment).values({ orgId: type.orgId, propertyId: type.propertyId, venueId: hall!.id, preset: 'projector' });
        await tx.insert(eventSequence).values({ orgId: type.orgId, propertyId: type.propertyId, nextNo: 2 });
        const [booking] = await tx.insert(event).values({ orgId: type.orgId, propertyId: type.propertyId, eventNo: 1, name: 'Training', type: 'training', organiserName: 'NGO X', contactName: 'Sita', createdBy: 'seed' }).returning({ id: event.id });
        const [eventDate] = await tx.insert(eventDay).values({ orgId: type.orgId, propertyId: type.propertyId, eventId: booking!.id, date: '2026-12-09', expected: 40, guaranteed: 40 }).returning({ id: eventDay.id });
        const [heldSession] = await tx.insert(eventSession).values({ orgId: type.orgId, propertyId: type.propertyId, eventId: booking!.id, eventDayId: eventDate!.id, venueId: hall!.id, startsAt: new Date('2026-12-09T03:15:00Z'), endsAt: new Date('2026-12-09T11:15:00Z'), layout: 'theatre', slot: 'full_day', priceMinor: 0n, blocksVenue: true }).returning({ id: eventSession.id });
        // Shared equipment (Unit 15.6)
        const [projector] = await tx.insert(equipmentItem).values({ orgId: type.orgId, propertyId: type.propertyId, name: 'Projector', quantity: 1 }).returning({ id: equipmentItem.id });
        await tx.insert(eventSessionEquipment).values({ orgId: type.orgId, propertyId: type.propertyId, sessionId: heldSession!.id, itemId: projector!.id, quantity: 1 });
        // Event charges (Unit 14.3) and the guest list (Unit 14.4)
        await tx.insert(eventMeal).values({ orgId: type.orgId, propertyId: type.propertyId, eventId: booking!.id, eventDayId: eventDate!.id, menuItemId: dish!.id, name: 'Momo', chargeCodeId: roomCharge.get(type.propertyId)!, unitPriceMinor: 450_00n, serveAt: new Date('2026-12-09T06:45:00Z'), plannedPlates: 40 });
        await tx.insert(eventLine).values({ orgId: type.orgId, propertyId: type.propertyId, eventId: booking!.id, kind: 'extra', description: 'Projector', chargeCodeId: roomCharge.get(type.propertyId)!, quantity: 1, unitPriceMinor: 2000_00n });
        await tx.insert(eventSetting).values({ orgId: type.orgId, propertyId: type.propertyId });
        await tx.insert(eventAttendee).values({ orgId: type.orgId, propertyId: type.propertyId, eventId: booking!.id, name: 'Sita Sharma' });
        await tx.insert(confirmationSequence).values({ orgId: type.orgId, propertyId: type.propertyId, prefix: 'KAT', nextValue: 100002 });
        // Group blocks (Unit 12.1): a block with its house account, a room type, a night and a deposit
        const [master] = await tx.insert(folio).values({ orgId: type.orgId, propertyId: type.propertyId, payeeName: 'Wedding' }).returning({ id: folio.id });
        const [held] = await tx.insert(groupBlock).values({ orgId: type.orgId, propertyId: type.propertyId, name: 'Wedding', ratePlanId, arrival: '2026-12-07', departure: '2026-12-08', releaseDate: '2026-12-06', folioId: master!.id, createdBy: 'seed' }).returning({ id: groupBlock.id });
        await tx.insert(groupBlockRoom).values({ orgId: type.orgId, propertyId: type.propertyId, blockId: held!.id, roomTypeId: type.id, rateMinor: 4_000_00n });
        await tx.insert(groupBlockNight).values({ orgId: type.orgId, propertyId: type.propertyId, blockId: held!.id, roomTypeId: type.id, stayDate: '2026-12-07', held: 1 });
        await tx.insert(groupBlockDeposit).values({ orgId: type.orgId, propertyId: type.propertyId, blockId: held!.id, dueDate: '2026-12-07', amountMinor: 100n });
        // Partner portal (Unit 12.2): someone invited to the company account's portal, and a plan it books there
        await tx.insert(partnerMember).values({ orgId: type.orgId, propertyId: type.propertyId, companyAccountId: company!.id, email: `agent@${type.orgId.replaceAll('_', '-')}.test`, name: 'Agent', invitedBy: 'seed' });
        await tx.insert(ratePlanAccount).values({ orgId: type.orgId, propertyId: type.propertyId, ratePlanId, companyAccountId: company!.id, createdBy: 'seed' });
        // Dynamic pricing (Unit 12.3): a rule of the property's plan
        await tx.insert(pricingRule).values({ orgId: type.orgId, propertyId: type.propertyId, ratePlanId, name: 'Busy', kind: 'occupancy', minValue: 8000, adjustmentBps: 1000, createdBy: 'seed' });
        // Payables (Unit 15.1): a vendor, a TDS type, a bill and its line, a payment allocated to it with TDS, a
        // credit note, and a second bill cancelled
        const [seller] = await tx.insert(vendor).values({ orgId: type.orgId, propertyId: type.propertyId, name: 'Sharma Traders', createdBy: 'seed' }).returning({ id: vendor.id });
        const [withheld] = await tx.insert(tdsType).values({ orgId: type.orgId, propertyId: type.propertyId, name: 'Rent', rateBps: 1000, accountId: ledgerAccount!.id }).returning({ id: tdsType.id });
        const bills = await tx.insert(purchaseBill).values(['B-1', 'B-2'].map(billNumber => ({ orgId: type.orgId, propertyId: type.propertyId, vendorId: seller!.id, billNumber, billDate: '2026-12-07', businessDate: '2026-12-07', dueDate: '2027-01-06', subtotalMinor: 100n, vatMinor: 0n, totalMinor: 100n, currency: 'NPR', journalEntryId: entry!.id, createdBy: 'seed' }))).returning({ id: purchaseBill.id });
        await tx.insert(purchaseBillLine).values({ orgId: type.orgId, propertyId: type.propertyId, billId: bills[0]!.id, lineNo: 1, accountId: ledgerAccount!.id, description: 'Rice', quantityMilli: 1000n, unitPriceMinor: 100n, amountMinor: 100n, vatMinor: 0n });
        const [vendorPaid] = await tx.insert(vendorPayment).values({ orgId: type.orgId, propertyId: type.propertyId, vendorId: seller!.id, method: 'cash', amountMinor: 50n, tdsTypeId: withheld!.id, tdsBaseMinor: 50n, tdsMinor: 5n, currency: 'NPR', businessDate: '2026-12-07', journalEntryId: entry!.id, createdBy: 'seed' }).returning({ id: vendorPayment.id });
        await tx.insert(apAllocation).values({ orgId: type.orgId, propertyId: type.propertyId, paymentId: vendorPaid!.id, billId: bills[0]!.id, amountMinor: 50n });
        await tx.insert(vendorCredit).values({ orgId: type.orgId, propertyId: type.propertyId, billId: bills[0]!.id, accountId: ledgerAccount!.id, amountMinor: 10n, vatMinor: 0n, reason: 'seed', businessDate: '2026-12-07', journalEntryId: entry!.id, createdBy: 'seed' });
        await tx.insert(billCancellation).values({ orgId: type.orgId, propertyId: type.propertyId, billId: bills[1]!.id, reason: 'seed', businessDate: '2026-12-07', journalEntryId: entry!.id, createdBy: 'seed' });
      }
    });
  });

  afterAll(async () => {
    await t.close();
  });

  it('runs tenant transactions as stayflo_app, not the owner', async () => {
    // DbExecutor is driver-agnostic, so execute() is untyped; PGlite returns { rows }
    const role = await asTenant(ORG_A, async tx => ((await tx.execute(sql`select current_user as u`)) as { rows: unknown[] }).rows[0]);

    expect(role).toEqual({ u: 'stayflo_app' });
  });

  it('returns only the current org\'s rows when the WHERE filter is omitted', async () => {
    const seen = await asTenant(ORG_A, async tx => ({
      organizations: await tx.select({ id: organization.id }).from(organization),
      members: await tx.select({ orgId: orgMember.orgId }).from(orgMember),
      properties: await tx.select({ name: property.name }).from(property),
      grants: await tx.select({ userId: propertyMember.userId }).from(propertyMember),
      businessDays: await tx.select({ orgId: businessDay.orgId }).from(businessDay),
      roomTypes: await tx.select({ orgId: roomType.orgId }).from(roomType),
      rooms: await tx.select({ orgId: room.orgId }).from(room),
      inventory: await tx.select({ orgId: roomTypeInventory.orgId }).from(roomTypeInventory),
      ratePlans: await tx.select({ orgId: ratePlan.orgId }).from(ratePlan),
      ratePrices: await tx.select({ orgId: ratePrice.orgId }).from(ratePrice),
      rateRestrictions: await tx.select({ orgId: rateRestriction.orgId }).from(rateRestriction),
      guests: await tx.select({ orgId: guest.orgId }).from(guest),
      reservations: await tx.select({ orgId: reservation.orgId }).from(reservation),
      nights: await tx.select({ orgId: reservationNight.orgId }).from(reservationNight),
      folios: await tx.select({ orgId: folio.orgId }).from(folio),
      sequences: await tx.select({ orgId: confirmationSequence.orgId }).from(confirmationSequence),
      assignments: await tx.select({ orgId: roomAssignment.orgId }).from(roomAssignment),
      registrations: await tx.select({ orgId: registration.orgId }).from(registration),
      vehicles: await tx.select({ orgId: reservationVehicle.orgId }).from(reservationVehicle),
      venues: await tx.select({ orgId: venue.orgId }).from(venue),
      venueEquipment: await tx.select({ orgId: venueEquipment.orgId }).from(venueEquipment),
      eventSequences: await tx.select({ orgId: eventSequence.orgId }).from(eventSequence),
      events: await tx.select({ orgId: event.orgId }).from(event),
      eventDays: await tx.select({ orgId: eventDay.orgId }).from(eventDay),
      eventSessions: await tx.select({ orgId: eventSession.orgId }).from(eventSession),
      eventMeals: await tx.select({ orgId: eventMeal.orgId }).from(eventMeal),
      eventLines: await tx.select({ orgId: eventLine.orgId }).from(eventLine),
      eventSettings: await tx.select({ orgId: eventSetting.orgId }).from(eventSetting),
      eventAttendees: await tx.select({ orgId: eventAttendee.orgId }).from(eventAttendee),
      equipmentItems: await tx.select({ orgId: equipmentItem.orgId }).from(equipmentItem),
      sessionEquipment: await tx.select({ orgId: eventSessionEquipment.orgId }).from(eventSessionEquipment),
      vendors: await tx.select({ orgId: vendor.orgId }).from(vendor),
      tdsTypes: await tx.select({ orgId: tdsType.orgId }).from(tdsType),
      bills: await tx.select({ orgId: purchaseBill.orgId }).from(purchaseBill),
      billLines: await tx.select({ orgId: purchaseBillLine.orgId }).from(purchaseBillLine),
      vendorPayments: await tx.select({ orgId: vendorPayment.orgId }).from(vendorPayment),
      apAllocations: await tx.select({ orgId: apAllocation.orgId }).from(apAllocation),
      vendorCredits: await tx.select({ orgId: vendorCredit.orgId }).from(vendorCredit),
      billCancellations: await tx.select({ orgId: billCancellation.orgId }).from(billCancellation),
      statusLog: await tx.select({ orgId: roomStatusLog.orgId }).from(roomStatusLog),
      hkTasks: await tx.select({ orgId: hkTask.orgId }).from(hkTask),
      tickets: await tx.select({ orgId: maintenanceTicket.orgId }).from(maintenanceTicket),
      accounts: await tx.select({ orgId: account.orgId }).from(account),
      chargeCodes: await tx.select({ orgId: chargeCode.orgId }).from(chargeCode),
      taxCodes: await tx.select({ orgId: taxCode.orgId }).from(taxCode),
      taxRules: await tx.select({ orgId: taxRule.orgId }).from(taxRule),
      postings: await tx.select({ orgId: folioPosting.orgId }).from(folioPosting),
      routingRules: await tx.select({ orgId: routingRule.orgId }).from(routingRule),
      payments: await tx.select({ orgId: payment.orgId }).from(payment),
      gateways: await tx.select({ orgId: paymentGateway.orgId }).from(paymentGateway),
      channelConnections: await tx.select({ orgId: channelConnection.orgId }).from(channelConnection),
      channelMappings: await tx.select({ orgId: channelMapping.orgId }).from(channelMapping),
      channelAriDirty: await tx.select({ orgId: channelAriDirty.orgId }).from(channelAriDirty),
      channelSyncLogs: await tx.select({ orgId: channelSyncLog.orgId }).from(channelSyncLog),
      channelBookings: await tx.select({ orgId: channelBooking.orgId }).from(channelBooking),
      channelBookingRooms: await tx.select({ orgId: channelBookingRoom.orgId }).from(channelBookingRoom),
      emailLogs: await tx.select({ orgId: emailLog.orgId }).from(emailLog),
      websites: await tx.select({ orgId: website.orgId }).from(website),
      websiteMedia: await tx.select({ orgId: websiteMedia.orgId }).from(websiteMedia),
      websiteDomains: await tx.select({ orgId: websiteDomain.orgId }).from(websiteDomain),
      secrets: await tx.select({ orgId: propertySecret.orgId }).from(propertySecret),
      intents: await tx.select({ orgId: paymentIntent.orgId }).from(paymentIntent),
      journalEntries: await tx.select({ orgId: journalEntry.orgId }).from(journalEntry),
      journalLines: await tx.select({ orgId: journalLine.orgId }).from(journalLine),
      invoices: await tx.select({ orgId: invoice.orgId }).from(invoice),
      cbmsSyncs: await tx.select({ orgId: cbmsSync.orgId }).from(cbmsSync),
      companyAccounts: await tx.select({ orgId: companyAccount.orgId }).from(companyAccount),
      groupSettings: await tx.select({ orgId: groupSetting.orgId }).from(groupSetting),
      fxRates: await tx.select({ orgId: fxRate.orgId }).from(fxRate),
      groupBlocks: await tx.select({ orgId: groupBlock.orgId }).from(groupBlock),
      groupBlockRooms: await tx.select({ orgId: groupBlockRoom.orgId }).from(groupBlockRoom),
      groupBlockNights: await tx.select({ orgId: groupBlockNight.orgId }).from(groupBlockNight),
      groupBlockDeposits: await tx.select({ orgId: groupBlockDeposit.orgId }).from(groupBlockDeposit),
      partnerMembers: await tx.select({ orgId: partnerMember.orgId }).from(partnerMember),
      ratePlanAccounts: await tx.select({ orgId: ratePlanAccount.orgId }).from(ratePlanAccount),
      pricingRules: await tx.select({ orgId: pricingRule.orgId }).from(pricingRule),
      arItems: await tx.select({ orgId: arItem.orgId }).from(arItem),
      arPayments: await tx.select({ orgId: arPayment.orgId }).from(arPayment),
      arAllocations: await tx.select({ orgId: arAllocation.orgId }).from(arAllocation),
      arWriteOffs: await tx.select({ orgId: arWriteOff.orgId }).from(arWriteOff),
      invoicePostings: await tx.select({ orgId: invoicePosting.orgId }).from(invoicePosting),
      invoiceSequences: await tx.select({ orgId: invoiceSequence.orgId }).from(invoiceSequence),
      nightAuditRuns: await tx.select({ orgId: nightAuditRun.orgId }).from(nightAuditRun),
      nightAuditSteps: await tx.select({ orgId: nightAuditStep.orgId }).from(nightAuditStep),
      nightAuditAcks: await tx.select({ orgId: nightAuditAck.orgId }).from(nightAuditAck),
      dailyStats: await tx.select({ orgId: dailyStat.orgId }).from(dailyStat),
      reportExports: await tx.select({ orgId: reportExport.orgId }).from(reportExport),
      importBatches: await tx.select({ orgId: importBatch.orgId }).from(importBatch),
      importRows: await tx.select({ orgId: importRow.orgId }).from(importRow),
      importTemplates: await tx.select({ orgId: importTemplate.orgId }).from(importTemplate),
      menuCategories: await tx.select({ orgId: menuCategory.orgId }).from(menuCategory),
      menuItems: await tx.select({ orgId: menuItem.orgId }).from(menuItem),
      roomQrs: await tx.select({ orgId: roomQr.orgId }).from(roomQr),
      kotSequences: await tx.select({ orgId: kotSequence.orgId }).from(kotSequence),
      kitchenOrders: await tx.select({ orgId: kitchenOrder.orgId }).from(kitchenOrder),
      kitchenOrderItems: await tx.select({ orgId: kitchenOrderItem.orgId }).from(kitchenOrderItem),
      guestAccessAttempts: await tx.select({ orgId: guestAccessAttempt.orgId }).from(guestAccessAttempt),
      // Inserted for each org by the trial trigger (Unit 7.1)
      subscriptions: await tx.select({ orgId: subscription.orgId }).from(subscription),
    }));

    expect(seen).toEqual({
      organizations: [{ id: ORG_A }],
      members: [{ orgId: ORG_A }],
      properties: [{ name: 'A Kathmandu' }],
      grants: [{ userId: 'user_a' }],
      businessDays: [{ orgId: ORG_A }],
      roomTypes: [{ orgId: ORG_A }],
      rooms: [{ orgId: ORG_A }],
      inventory: [{ orgId: ORG_A }],
      ratePlans: [{ orgId: ORG_A }],
      ratePrices: [{ orgId: ORG_A }],
      rateRestrictions: [{ orgId: ORG_A }],
      guests: [{ orgId: ORG_A }],
      reservations: [{ orgId: ORG_A }],
      nights: [{ orgId: ORG_A }],
      folios: [{ orgId: ORG_A }, { orgId: ORG_A }],
      sequences: [{ orgId: ORG_A }],
      assignments: [{ orgId: ORG_A }],
      registrations: [{ orgId: ORG_A }],
      vehicles: [{ orgId: ORG_A }],
      venues: [{ orgId: ORG_A }],
      venueEquipment: [{ orgId: ORG_A }],
      eventSequences: [{ orgId: ORG_A }],
      events: [{ orgId: ORG_A }],
      eventDays: [{ orgId: ORG_A }],
      eventSessions: [{ orgId: ORG_A }],
      eventMeals: [{ orgId: ORG_A }],
      eventLines: [{ orgId: ORG_A }],
      eventSettings: [{ orgId: ORG_A }],
      eventAttendees: [{ orgId: ORG_A }],
      equipmentItems: [{ orgId: ORG_A }],
      sessionEquipment: [{ orgId: ORG_A }],
      vendors: [{ orgId: ORG_A }],
      tdsTypes: [{ orgId: ORG_A }],
      bills: [{ orgId: ORG_A }, { orgId: ORG_A }],
      billLines: [{ orgId: ORG_A }],
      vendorPayments: [{ orgId: ORG_A }],
      apAllocations: [{ orgId: ORG_A }],
      vendorCredits: [{ orgId: ORG_A }],
      billCancellations: [{ orgId: ORG_A }],
      statusLog: [{ orgId: ORG_A }],
      hkTasks: [{ orgId: ORG_A }],
      tickets: [{ orgId: ORG_A }],
      accounts: [{ orgId: ORG_A }],
      chargeCodes: [{ orgId: ORG_A }],
      taxCodes: [{ orgId: ORG_A }],
      taxRules: [{ orgId: ORG_A }],
      postings: [{ orgId: ORG_A }, { orgId: ORG_A }],
      routingRules: [{ orgId: ORG_A }],
      payments: [{ orgId: ORG_A }],
      gateways: [{ orgId: ORG_A }],
      channelConnections: [{ orgId: ORG_A }],
      channelMappings: [{ orgId: ORG_A }],
      channelAriDirty: [{ orgId: ORG_A }],
      channelSyncLogs: [{ orgId: ORG_A }],
      channelBookings: [{ orgId: ORG_A }],
      channelBookingRooms: [{ orgId: ORG_A }],
      emailLogs: [{ orgId: ORG_A }],
      websites: [{ orgId: ORG_A }],
      websiteMedia: [{ orgId: ORG_A }],
      websiteDomains: [{ orgId: ORG_A }],
      secrets: [{ orgId: ORG_A }],
      intents: [{ orgId: ORG_A }],
      journalEntries: [{ orgId: ORG_A }],
      journalLines: [{ orgId: ORG_A }, { orgId: ORG_A }],
      invoices: [{ orgId: ORG_A }],
      cbmsSyncs: [{ orgId: ORG_A }],
      companyAccounts: [{ orgId: ORG_A }],
      groupSettings: [{ orgId: ORG_A }],
      fxRates: [{ orgId: ORG_A }],
      groupBlocks: [{ orgId: ORG_A }],
      groupBlockRooms: [{ orgId: ORG_A }],
      groupBlockNights: [{ orgId: ORG_A }],
      groupBlockDeposits: [{ orgId: ORG_A }],
      partnerMembers: [{ orgId: ORG_A }],
      ratePlanAccounts: [{ orgId: ORG_A }],
      pricingRules: [{ orgId: ORG_A }],
      arItems: [{ orgId: ORG_A }],
      arPayments: [{ orgId: ORG_A }],
      arAllocations: [{ orgId: ORG_A }],
      arWriteOffs: [{ orgId: ORG_A }],
      invoicePostings: [{ orgId: ORG_A }],
      invoiceSequences: [{ orgId: ORG_A }],
      nightAuditRuns: [{ orgId: ORG_A }],
      nightAuditSteps: [{ orgId: ORG_A }],
      nightAuditAcks: [{ orgId: ORG_A }],
      dailyStats: [{ orgId: ORG_A }],
      reportExports: [{ orgId: ORG_A }],
      importBatches: [{ orgId: ORG_A }],
      importRows: [{ orgId: ORG_A }],
      importTemplates: [{ orgId: ORG_A }],
      menuCategories: [{ orgId: ORG_A }],
      menuItems: [{ orgId: ORG_A }],
      roomQrs: [{ orgId: ORG_A }],
      kotSequences: [{ orgId: ORG_A }],
      kitchenOrders: [{ orgId: ORG_A }],
      kitchenOrderItems: [{ orgId: ORG_A }],
      guestAccessAttempts: [{ orgId: ORG_A }],
      subscriptions: [{ orgId: ORG_A }],
    });
  });

  it('cannot update or read another org\'s row even by its id', async () => {
    const result = await asTenant(ORG_A, async tx => ({
      read: await tx.select().from(property).where(eq(property.id, propertyB)),
      updated: await tx.update(property).set({ name: 'hijacked' }).where(eq(property.id, propertyB)).returning(),
    }));

    expect(result).toEqual({ read: [], updated: [] });

    const [b] = await t.db.select({ name: property.name }).from(property).where(eq(property.id, propertyB));

    expect(b).toEqual({ name: 'B Kathmandu' });
  });

  it('rejects inserting a row for another org (WITH CHECK)', async () => {
    const insert = asTenant(ORG_A, tx => tx.insert(property).values({
      orgId: ORG_B,
      slug: 'pokhara',
      name: 'Planted',
      currentBusinessDate: '2026-12-07',
    }));

    expect(await pgCode(insert)).toBe('42501');
  });

  it('rejects moving a row to another org', async () => {
    const move = asTenant(ORG_A, tx => tx.update(property).set({ orgId: ORG_B }).where(eq(property.orgId, ORG_A)));

    expect(await pgCode(move)).toBe('42501');
  });

  it('denies writes the role has no grant for', async () => {
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(property)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.update(orgMember).set({ clerkRole: 'org:admin' })))).toBe('42501');
    // INSERT on organization is granted (property creation before the Clerk webhook), but only for the session's own org
    expect(await pgCode(asTenant(ORG_A, tx => tx.insert(organization).values({ id: 'org_new', name: 'x', clerkUpdatedAt: 0 })))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(businessDay)))).toBe('42501');

    // Rooms and room types are deactivated, guests kept, reservations cancelled: never deleted. Only an
    // import rollback may delete them (Unit 6.4), and the restrictive policy lets it reach imported rows only
    const deletes = async (fn: Parameters<typeof tenantTransaction<unknown[]>>[2]) => (await asTenant(ORG_A, fn)).length;

    expect(await deletes(tx => tx.delete(room).returning({ id: room.id }))).toBe(0);
    expect(await deletes(tx => tx.delete(roomType).returning({ id: roomType.id }))).toBe(0);
    expect(await deletes(tx => tx.delete(roomTypeInventory).returning({ id: roomTypeInventory.roomTypeId }))).toBe(0);
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(ratePlan)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(ratePrice)))).toBe('42501');
    expect(await deletes(tx => tx.delete(guest).returning({ id: guest.id }))).toBe(0);
    expect(await deletes(tx => tx.delete(reservation).returning({ id: reservation.id }))).toBe(0);

    // Unposted nights can be deleted (a modification redoes them, Unit 2.3); a posted night can't
    const [roomPosting] = await systemTransaction(t.db, tx => tx.select({ id: folioPosting.id }).from(folioPosting).where(and(eq(folioPosting.orgId, ORG_A), eq(folioPosting.kind, 'charge'))));
    await systemTransaction(t.db, tx => tx.update(reservationNight).set({ postedPostingId: roomPosting!.id }).where(eq(reservationNight.orgId, ORG_A)));

    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(reservationNight)))).toBe('SF001');
    expect(await pgCode(asTenant(ORG_A, tx => tx.update(reservationNight).set({ amountMinor: 1n })))).toBe('SF001');
    // ...and its posting is set once (Unit 4.10)
    expect(await pgCode(asTenant(ORG_A, tx => tx.update(reservationNight).set({ postedPostingId: null })))).toBe('SF001');
    expect(await deletes(tx => tx.delete(folio).returning({ id: folio.id }))).toBe(0);
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(confirmationSequence)))).toBe('42501');
    // Room holds are released, never deleted (but an imported reservation's, on rollback)
    expect(await deletes(tx => tx.delete(roomAssignment).returning({ id: roomAssignment.id }))).toBe(0);
    // A registration is the stay's police-reporting record: never deleted
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(registration)))).toBe('42501');
    // The room status log is history: append-only
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(roomStatusLog)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.update(roomStatusLog).set({ to: 'clean' })))).toBe('42501');
    // Tasks are skipped, never deleted
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(hkTask)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(maintenanceTicket)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(account)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(chargeCode)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(taxCode)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(folioPosting)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(payment)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(paymentIntent)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(paymentGateway)))).toBe('42501');
    // A connection is disconnected, never deleted (Unit 9.1)
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(channelConnection)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(channelSyncLog)))).toBe('42501');
    // What a channel sent is kept: a revision is never deleted, and its payload never rewritten (Unit 9.4)
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(channelBooking)))).toBe('42501');
    // A sent email is a fact: its record is never rewritten or removed (Unit 10.3)
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(emailLog)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.update(emailLog).set({ recipient: 'x@example.com' })))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.update(channelBooking).set({ payloadCiphertext: 'forged' })))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(journalEntry)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(invoice)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.update(invoice).set({ buyerName: 'Changed' })))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(invoiceSequence)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(nightAuditRun)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(nightAuditAck)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(dailyStat)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(reportExport)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(importBatch)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(importTemplate)))).toBe('42501');
    expect(await deletes(tx => tx.delete(menuItem).returning({ id: menuItem.id }))).toBe(0);
    expect(await deletes(tx => tx.delete(menuCategory).returning({ id: menuCategory.id }))).toBe(0);
    expect(await deletes(tx => tx.delete(roomQr).returning({ id: roomQr.roomId }))).toBe(0);
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(kotSequence)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(guestAccessAttempt)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.update(guestAccessAttempt).set({ ok: true })))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.delete(kitchenOrder)))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.update(journalLine).set({ debitMinor: 0n })))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.update(folioPosting).set({ amountMinor: 0n })))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.insert(roomType).values({ orgId: ORG_B, propertyId: propertyB, code: 'STD', name: 'x', baseOccupancy: 1, maxOccupancy: 1, maxAdults: 1 })))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.insert(businessDay).values({ orgId: ORG_B, propertyId: propertyB, businessDate: '2026-12-08', status: 'closed' })))).toBe('42501');
    expect(await pgCode(asTenant(ORG_A, tx => tx.insert(propertyMember).values({
      orgId: ORG_B,
      propertyId: propertyB,
      userId: 'user_a',
      role: 'general_manager',
      grantedBy: 'user_a',
    })))).toBe('42501');
  });

  it('isolates audit_log and idempotency_key the same way', async () => {
    await asTenant(ORG_B, async (tx) => {
      await tx.insert(auditLog).values({ orgId: ORG_B, actorType: 'user', action: 'test' });
      await tx.insert(idempotencyKey).values({ orgId: ORG_B, key: crypto.randomUUID(), userId: 'user_b', action: 'test', response: {} });
    });

    const seenByA = await asTenant(ORG_A, async tx => ({
      audit: await tx.select().from(auditLog),
      keys: await tx.select().from(idempotencyKey),
    }));

    expect(seenByA).toEqual({ audit: [], keys: [] });
    expect(await pgCode(asTenant(ORG_A, tx => tx.insert(auditLog).values({ orgId: ORG_B, actorType: 'user', action: 'x' })))).toBe('42501');
  });

  it('deletes only the current org\'s rows where deleting is allowed (cleared rate restrictions)', async () => {
    await asTenant(ORG_A, tx => tx.delete(rateRestriction));

    const left = await systemTransaction(t.db, tx => tx.select({ orgId: rateRestriction.orgId }).from(rateRestriction));

    expect(left).toEqual([{ orgId: ORG_B }]);
  });

  it('does not leak the tenant setting or role past the transaction', async () => {
    await asTenant(ORG_A, async tx => tx.select().from(property));

    const after = await t.db.execute(sql`select current_user as u, current_setting('app.org_id', true) as org`);

    expect(after.rows[0]).toEqual({ u: 'postgres', org: '' });
  });

  it('lets the system context see every org (owner role, used only by the Clerk mirror and relay)', async () => {
    const all = await systemTransaction(t.db, tx => tx.select({ orgId: property.orgId }).from(property));

    expect(all).toHaveLength(2);
  });

  it('makes audit_log append-only even for the owner', async () => {
    await systemTransaction(t.db, tx => tx.insert(auditLog).values({ orgId: ORG_A, actorType: 'system', action: 'test' }));

    expect(await pgCode(systemTransaction(t.db, tx => tx.update(auditLog).set({ action: 'edited' })))).toBe('SF001');
    expect(await pgCode(systemTransaction(t.db, tx => tx.delete(auditLog)))).toBe('SF001');
  });
});
