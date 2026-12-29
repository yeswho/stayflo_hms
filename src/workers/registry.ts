import type { JobHandler } from '@/server/jobs';
import type { Topic, TopicPayload } from '@/server/topics';
import { bookingHoldExpired, bookingRefund, paymentSettled } from '@/features/booking';
import { ariChanged, channelAck, channelAlertsJob, channelApply, channelPull, channelPullAll, channelPush, channelResync, channelResyncAll, channelSweep } from '@/features/channels';
import { cityLedgerStatement } from '@/features/city-ledger';
import { fxNrbAll, fxNrbFetch } from '@/features/consolidation';
import { commitImport, parseImport, rollbackImport, validateImport } from '@/features/imports';
import { materializeAll, materializeProperty } from '@/features/inventory';
import { cbmsCreditNoteIssued, cbmsInvoiceIssued, cbmsSyncJob, renderInvoicePdf } from '@/features/invoicing';
import { runAuditStep, runScheduledAudit, tickAudits } from '@/features/night-audit';
import { notify, sendBookingEmail, sendGroupDepositReminder } from '@/features/notifications';
import { partnerInvited } from '@/features/partners';
import { pollIntents, verifyIntent } from '@/features/payments';
import { pricingEvaluate, pricingSweep } from '@/features/rates';
import { renderReportExport } from '@/features/reports';
import { groupBlockRelease, groupBlockSweep, reservationCancelled, reservationCreated } from '@/features/reservations';
import { pruneGuestAttempts } from '@/features/restaurant';
import { websiteDomainCheck, websiteDomainRelease } from '@/features/website';
import { systemPing } from './systemPing';

// Topic → handler. Feature handlers come from `@/features/<x>` (their jobs.ts, exported through index.ts).
// The mapped type makes a missing handler a type error.
export const HANDLERS: { [T in Topic]: JobHandler<TopicPayload<T>> } = {
  'system.ping': systemPing,
  'inventory.materialize': materializeProperty,
  'inventory.materialize_all': materializeAll,
  'reservation.created': reservationCreated,
  'reservation.cancelled': reservationCancelled,
  'group_block.sweep': groupBlockSweep,
  'group_block.release': groupBlockRelease,
  'group_block.remind': sendGroupDepositReminder,
  'pricing.sweep': pricingSweep,
  'pricing.evaluate': pricingEvaluate,
  'payments.poll': pollIntents,
  'payments.verify': verifyIntent,
  'city_ledger.statement': cityLedgerStatement,
  'partner.invited': partnerInvited,
  'fx.nrb_fetch': fxNrbFetch,
  'fx.nrb_all': fxNrbAll,
  'invoice.render_pdf': renderInvoicePdf,
  'invoice.issued': cbmsInvoiceIssued,
  'credit_note.issued': cbmsCreditNoteIssued,
  'cbms.sync': cbmsSyncJob,
  'night_audit.step': runAuditStep,
  'night_audit.tick': tickAudits,
  'night_audit.scheduled': runScheduledAudit,
  'report.export': renderReportExport,
  'import.parse': parseImport,
  'import.validate': validateImport,
  'import.commit': commitImport,
  'import.rollback': rollbackImport,
  'restaurant.prune_guest_attempts': pruneGuestAttempts,
  'ari.changed': ariChanged,
  'channel.push': channelPush,
  'channel.resync': channelResync,
  'channel.resync_all': channelResyncAll,
  'channel.sweep': channelSweep,
  'channel.pull': channelPull,
  'channel.ack': channelAck,
  'channel.apply': channelApply,
  'channel.pull_all': channelPullAll,
  'channel.alerts': channelAlertsJob,
  'notification': notify,
  'notification.email': sendBookingEmail,
  'payment.settled': paymentSettled,
  'booking.hold_expired': bookingHoldExpired,
  'booking.refund': bookingRefund,
  'website_domain.check': websiteDomainCheck,
  'website_domain.release': websiteDomainRelease,
};
