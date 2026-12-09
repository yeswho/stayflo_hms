'use server';

import { action } from '@/server/action';
import { AddRoutingRuleInput, AddWindowInput, CreateHouseAccountInput, PostChargeInput, RecordPaymentInput, RefundInput, RemoveRoutingRuleInput, ReversePostingInput, TransferInput } from './model';
import * as ledger from './service/ledger';
import * as payments from './service/payments';
import * as routing from './service/routing';

// Folios (Units 4.2–4.3): on the reservation page and /house-accounts. Posting needs folio.post, reversing
// folio.reverse, moving charges folio.transfer, routing rules folio.routing, payments payment.collect and
// refunds payment.refund (PRD §3; refunds are blocked while impersonating).

export const postCharge = action(
  { name: 'folio.post', scope: 'property', permission: 'folio.post', input: PostChargeInput, idempotent: true },
  ({ ctx, tx, input, audit }) => ledger.postCharge(ctx, tx, input, audit),
);

export const reversePosting = action(
  { name: 'folio.reverse', scope: 'property', permission: 'folio.reverse', input: ReversePostingInput, idempotent: true },
  ({ ctx, tx, input, audit }) => ledger.reversePosting(ctx, tx, input, audit),
);

export const addWindow = action(
  { name: 'folio.add_window', scope: 'property', permission: 'folio.post', input: AddWindowInput, idempotent: true },
  ({ ctx, tx, input, audit }) => ledger.addWindow(ctx, tx, input, audit),
);

export const createHouseAccount = action(
  { name: 'folio.create_house_account', scope: 'property', permission: 'folio.post', input: CreateHouseAccountInput, idempotent: true },
  ({ ctx, tx, input, audit }) => ledger.createHouseAccount(ctx, tx, input, audit),
);

export const transferPostings = action(
  { name: 'folio.transfer', scope: 'property', permission: 'folio.transfer', input: TransferInput, idempotent: true },
  ({ ctx, tx, input, audit }) => ledger.transferPostings(ctx, tx, input, audit),
);

export const addRoutingRule = action(
  { name: 'folio.routing_add', scope: 'property', permission: 'folio.routing', input: AddRoutingRuleInput, idempotent: true },
  ({ ctx, tx, input, audit }) => routing.addRoutingRule(ctx, tx, input, audit),
);

export const removeRoutingRule = action(
  { name: 'folio.routing_remove', scope: 'property', permission: 'folio.routing', input: RemoveRoutingRuleInput, idempotent: true },
  ({ ctx, tx, input, audit }) => routing.removeRoutingRule(ctx, tx, input, audit),
);

export const recordPayment = action(
  { name: 'payment.record', scope: 'property', permission: 'payment.collect', input: RecordPaymentInput, idempotent: true },
  ({ ctx, tx, input, audit }) => payments.recordPayment(ctx, tx, input, audit),
);

export const refundPayment = action(
  { name: 'payment.refund', scope: 'property', permission: 'payment.refund', input: RefundInput, idempotent: true },
  ({ ctx, tx, input, audit }) => payments.refundPayment(ctx, tx, input, audit),
);
