import * as z from 'zod';

// Outbox topics (ARCHITECTURE §8): the payload contract shared by emit() in the app and the worker.
// Every topic needs a handler in src/workers/registry.ts; the type system enforces it.

export const QUEUES = ['default', 'night-audit', 'imports', 'exports', 'payments', 'channels'] as const;
export type QueueName = (typeof QUEUES)[number];

type TopicDefinition = {
  queue: QueueName;
  payload: z.ZodType;
  /** Delivery attempts before the job is marked dead (BullMQ retries with exponential backoff). */
  attempts: number;
};

export const TOPICS = {
  /** End-to-end check of app → outbox → relay → Redis → worker → job_run. */
  'system.ping': {
    queue: 'default',
    payload: z.object({ note: z.string().max(200).optional() }),
    attempts: 3,
  },
  /** Tops up one property's inventory to the 730-night horizon (tenant job). */
  'inventory.materialize': {
    queue: 'default',
    payload: z.object({ propertyId: z.uuid() }),
    attempts: 5,
  },
  /** Daily scheduler fan-out: one `inventory.materialize` per active property (platform job). */
  'inventory.materialize_all': {
    queue: 'default',
    payload: z.object({}),
    attempts: 3,
  },
  /**
   * A reservation was booked (Unit 2.2). No consumer yet: the confirmation message (Phase 2) subscribes
   * here. The channel push follows `ari.changed`, emitted with it.
   */
  'reservation.created': {
    queue: 'default',
    payload: z.object({ propertyId: z.uuid(), reservationId: z.uuid() }),
    attempts: 5,
  },
  /**
   * A reservation was cancelled (Unit 2.3) or marked no-show. `feeMinor` is the fee its plan's policy charges,
   * as a digit string (0 when free or waived). Unit 4.2 posts it to the folio.
   */
  'reservation.cancelled': {
    queue: 'default',
    payload: z.object({ propertyId: z.uuid(), reservationId: z.uuid(), kind: z.enum(['cancelled', 'no_show']), feeMinor: z.string().regex(/^\d+$/), currency: z.string() }),
    attempts: 5,
  },
  /**
   * Something sellable changed for a property (Unit 9.3, ARCHITECTURE §7.5): bookings and their changes,
   * room blocks, rooms added or removed, prices, restrictions, plans. Says *what* changed, never the new
   * value: the channel push recomputes from the database. Nights `from`…`to`, both included; no room type
   * or plan means all of them. Emitted inside the business transaction (rule 8).
   */
  'ari.changed': {
    queue: 'channels',
    payload: z.object({ propertyId: z.uuid(), roomTypeId: z.uuid().optional(), ratePlanId: z.uuid().optional(), from: z.iso.date(), to: z.iso.date(), availabilityOnly: z.boolean().optional() }),
    attempts: 5,
  },
  /** Sends a channel connection's dirty ARI to its partner in one batch (Unit 9.3, tenant job, debounced). */
  'channel.push': {
    queue: 'channels',
    payload: z.object({ propertyId: z.uuid(), connectionId: z.uuid() }),
    attempts: 6,
  },
  /** Marks a connection's whole push horizon dirty and pushes it: start, pause, mapping, nightly repair (tenant job). */
  'channel.resync': {
    queue: 'channels',
    payload: z.object({ propertyId: z.uuid(), connectionId: z.uuid() }),
    attempts: 3,
  },
  /**
   * Reads a connection's booking feed (Unit 9.4): stores each revision not stored yet, then queues the ack
   * and the apply. Queued by the partner's webhook, by `channel.pull_all` and after a resolve.
   */
  'channel.pull': {
    queue: 'channels',
    payload: z.object({ propertyId: z.uuid(), connectionId: z.uuid() }),
    attempts: 5,
  },
  /** Acknowledges a connection's stored revisions to the partner, after the pull that stored them committed (Unit 9.4). */
  'channel.ack': {
    queue: 'channels',
    payload: z.object({ propertyId: z.uuid(), connectionId: z.uuid() }),
    attempts: 6,
  },
  /** Applies a connection's oldest received revision, one per job, then queues the next (Unit 9.4). */
  'channel.apply': {
    queue: 'channels',
    payload: z.object({ propertyId: z.uuid(), connectionId: z.uuid() }),
    attempts: 5,
  },
  /** Every 5 minutes (platform): one `notification` per channel alert past its threshold (Unit 9.5). */
  'channel.alerts': {
    queue: 'channels',
    payload: z.object({}),
    attempts: 3,
  },
  /** Every two minutes (platform): a pull per syncing connection, for webhooks that never arrived (Unit 9.4). */
  'channel.pull_all': {
    queue: 'channels',
    payload: z.object({}),
    attempts: 3,
  },
  /**
   * Every minute (platform): queues a push for any connection with changes waiting over 30 seconds, a safety
   * net for a push the debounce skipped (a long transaction, clock skew) (Unit 9.3).
   */
  'channel.sweep': {
    queue: 'channels',
    payload: z.object({}),
    attempts: 3,
  },
  /** Nightly (platform): one `channel.resync` per syncing connection, spread out; prunes old sync logs (Unit 9.3). */
  'channel.resync_all': {
    queue: 'channels',
    payload: z.object({}),
    attempts: 3,
  },
  /**
   * Something the property's general managers should hear about (Unit 9.5): a channel failing, an OTA
   * booking waiting, a website payment that needs a person (Unit 10.3). `refId` is what it is about; sent by
   * email to each general manager with an email address (Unit 10.3, tenant job).
   */
  'notification': {
    queue: 'default',
    payload: z.object({
      propertyId: z.uuid(),
      kind: z.enum(['channel_failing', 'channel_booking_waiting', 'booking_payment_unmatched', 'booking_refund_due', 'partner_booking', 'partner_cancellation']),
      audience: z.enum(['general_manager']),
      refId: z.uuid(),
      since: z.iso.datetime(),
      detail: z.record(z.string(), z.string().max(200).nullable()).optional(),
    }),
    attempts: 5,
  },
  /**
   * An email to a guest about their website booking (Unit 10.3, ADR-032), in the language they booked in.
   * `event` makes each email its own (a second modification sends again); the send is deduplicated on it.
   */
  'notification.email': {
    queue: 'default',
    payload: z.object({
      propertyId: z.uuid(),
      kind: z.enum(['booking_confirmed', 'booking_modified', 'booking_cancelled']),
      reservationId: z.uuid(),
      event: z.string().min(1).max(100),
    }),
    attempts: 6,
  },
  /**
   * A gateway intent reached a final state (Unit 10.3): succeeded, failed or expired. Emitted by the
   * settlement, once per intent; a website booking confirms or releases its hold on it.
   */
  'payment.settled': {
    queue: 'payments',
    payload: z.object({ propertyId: z.uuid(), intentId: z.uuid(), status: z.enum(['succeeded', 'failed', 'expired']) }),
    attempts: 5,
  },
  /**
   * A website booking's hold ran out (Unit 10.3), delayed from its creation: unless the payment arrived,
   * the reservation is cancelled and its rooms go back on sale. Idempotent: a paid or released hold is left.
   */
  'booking.hold_expired': {
    queue: 'payments',
    payload: z.object({ propertyId: z.uuid(), reservationId: z.uuid() }),
    attempts: 5,
  },
  /**
   * Gives back what a guest paid online and is no longer owed (Unit 10.3): after cancelling on the website,
   * or a payment that arrived for a hold that couldn't be booked again. Through the gateway when it can refund.
   */
  'booking.refund': {
    queue: 'payments',
    payload: z.object({ propertyId: z.uuid(), reservationId: z.uuid(), reason: z.enum(['guest_cancelled', 'hold_lost']) }),
    attempts: 5,
  },
  /**
   * One check of a hotel's own domain (Unit 10.4, ADR-033): its ownership record, then the hosting provider. Not
   * there yet, it queues the next one (delayed); `seq` names the chain, so a "check again" retires the old one.
   */
  'website_domain.check': {
    queue: 'default',
    payload: z.object({ propertyId: z.uuid(), domainId: z.uuid(), seq: z.number().int().min(1) }),
    attempts: 5,
  },
  /** Takes a removed domain off the hosting project, unless another claim still needs it (Unit 10.4). */
  'website_domain.release': {
    queue: 'default',
    payload: z.object({ propertyId: z.uuid(), hostname: z.string().min(4).max(253) }),
    attempts: 8,
  },
  /** Every 2 minutes (platform): fans out one `payments.verify` per waiting gateway intent (Unit 4.5). */
  'payments.poll': {
    queue: 'payments',
    payload: z.object({}),
    attempts: 3,
  },
  /** Asks the gateway whether one intent was paid; posts the payment when it was (tenant job). */
  'payments.verify': {
    queue: 'payments',
    payload: z.object({ propertyId: z.uuid(), intentId: z.uuid() }),
    attempts: 5,
  },
  /** A Nepal invoice was issued (Unit 11.1, tenant job): it is posted to IRD's CBMS. */
  'invoice.issued': {
    queue: 'default',
    payload: z.object({ propertyId: z.uuid(), invoiceId: z.uuid() }),
    attempts: 5,
  },
  /** A Nepal credit note was issued (Unit 11.1, tenant job): it is posted to CBMS as a sales return. */
  'credit_note.issued': {
    queue: 'default',
    payload: z.object({ propertyId: z.uuid(), invoiceId: z.uuid() }),
    attempts: 5,
  },
  /** Another attempt at posting a document to CBMS: a delayed retry, or a new chain started by staff (Unit 11.1). */
  'cbms.sync': {
    queue: 'default',
    payload: z.object({ propertyId: z.uuid(), invoiceId: z.uuid(), seq: z.number().int().min(1) }),
    attempts: 5,
  },
  /**
   * Fetches Nepal Rastra Bank's rates for `from`–`to` and stores those the group uses (Unit 11.4, tenant job).
   * Queued nightly by `fx.nrb_all`, when the feed is switched on, and by "Fetch NRB rates".
   */
  'fx.nrb_fetch': {
    queue: 'default',
    payload: z.object({ from: z.iso.date(), to: z.iso.date() }),
    attempts: 5,
  },
  /** Daily (platform): one `fx.nrb_fetch` of the last few days per group with the NRB feed on (Unit 11.4). */
  'fx.nrb_all': {
    queue: 'default',
    payload: z.object({}),
    attempts: 3,
  },
  /**
   * Hourly (platform, Unit 12.1): queues `group_block.release` for open group blocks whose release date has
   * passed at their property, and `group_block.remind` for blocks with a deposit due soon not yet reminded.
   */
  'group_block.sweep': {
    queue: 'default',
    payload: z.object({}),
    attempts: 3,
  },
  /**
   * Hourly (platform, Unit 12.3): queues `pricing.evaluate` for every property with an active pricing rule,
   * so prices follow occupancy and lead time as bookings come in and days pass.
   */
  'pricing.sweep': {
    queue: 'default',
    payload: z.object({}),
    attempts: 3,
  },
  /** Reprices a property's base plans from their pricing rules (tenant job; idempotent, writes only changes). */
  'pricing.evaluate': {
    queue: 'default',
    payload: z.object({ propertyId: z.uuid() }),
    attempts: 5,
  },
  /** Gives a group block's unpicked rooms back to sale (tenant job; a block already released is a no-op). */
  'group_block.release': {
    queue: 'default',
    payload: z.object({ propertyId: z.uuid(), blockId: z.uuid() }),
    attempts: 5,
  },
  /** Emails a group's contact the deposits falling due and not paid, once per deposit (tenant job). */
  'group_block.remind': {
    queue: 'default',
    payload: z.object({ propertyId: z.uuid(), blockId: z.uuid() }),
    attempts: 5,
  },
  /**
   * Emails a company account's statement as of a business date, with its PDF (Unit 11.3, tenant job).
   * `requestId` is the staff request: the send is deduplicated on it.
   */
  'city_ledger.statement': {
    queue: 'exports',
    payload: z.object({ propertyId: z.uuid(), companyAccountId: z.uuid(), asOf: z.iso.date(), requestId: z.uuid() }),
    attempts: 5,
  },
  /**
   * Emails a partner their invitation to the portal (Unit 12.2, tenant job). `portalUrl` is the app's address
   * as the inviting staff member saw it: the worker doesn't know it.
   */
  'partner.invited': {
    queue: 'default',
    payload: z.object({ propertyId: z.uuid(), memberId: z.uuid(), portalUrl: z.url() }),
    attempts: 5,
  },
  /** Renders an invoice or credit note to PDF with headless Chromium and stores it (Unit 4.8, tenant job). */
  'invoice.render_pdf': {
    queue: 'exports',
    payload: z.object({ propertyId: z.uuid(), invoiceId: z.uuid() }),
    attempts: 5,
  },
  /**
   * Runs one step of a night audit (Unit 4.10, tenant job). A step that succeeds queues the next; one that
   * fails marks the run failed and waits for a retry from the page (FR-14.4), so BullMQ attempts only
   * cover a crashed worker.
   */
  'night_audit.step': {
    queue: 'night-audit',
    payload: z.object({ propertyId: z.uuid(), runId: z.uuid(), step: z.enum(['no_shows', 'room_charges', 'journal', 'statistics', 'close_day', 'exports']) }),
    attempts: 3,
  },
  /** Every minute (platform): queues a scheduled night audit for each property due now (Unit 4.11). */
  'night_audit.tick': {
    queue: 'night-audit',
    payload: z.object({}),
    attempts: 3,
  },
  /** Starts a property's scheduled audit of a business date, pre-checks auto-acknowledged (FR-14.3, tenant job). */
  'night_audit.scheduled': {
    queue: 'night-audit',
    payload: z.object({ propertyId: z.uuid(), businessDate: z.iso.date() }),
    attempts: 3,
  },
  /** Daily (platform): deletes guest QR attempts older than 7 days (Unit 5.7, ADR-026). */
  'restaurant.prune_guest_attempts': {
    queue: 'default',
    payload: z.object({}),
    attempts: 3,
  },
  /** Runs a report and stores it as CSV or XLSX in S3 (Unit 4.11, tenant job). */
  'report.export': {
    queue: 'exports',
    payload: z.object({ propertyId: z.uuid(), exportId: z.uuid() }),
    attempts: 3,
  },
  /** Reads an uploaded import file into staged rows (Unit 6.1, tenant job). */
  'import.parse': {
    queue: 'imports',
    payload: z.object({ batchId: z.uuid() }),
    attempts: 3,
  },
  /** Checks every staged row of a mapped batch (Unit 6.3, tenant job). */
  'import.validate': {
    queue: 'imports',
    payload: z.object({ batchId: z.uuid() }),
    attempts: 3,
  },
  /** Commits one chunk of a checked batch's valid rows, then queues the next (Unit 6.4, tenant job). */
  'import.commit': {
    queue: 'imports',
    payload: z.object({ batchId: z.uuid(), chunk: z.number().int().min(0) }),
    attempts: 3,
  },
  /** Rolls a committed batch back, or records what blocks it (Unit 6.4, tenant job). */
  'import.rollback': {
    queue: 'imports',
    payload: z.object({ batchId: z.uuid() }),
    attempts: 3,
  },
} as const satisfies Record<string, TopicDefinition>;

export type Topic = keyof typeof TOPICS;
export type TopicPayload<T extends Topic> = z.output<(typeof TOPICS)[T]['payload']>;

export function isTopic(name: string): name is Topic {
  return Object.hasOwn(TOPICS, name);
}
