'use server';

import { action } from '@/server/action';
import { publicOrigin } from '@/server/origin';
import { CheckIntentInput, CreateIntentInput, GatewayRefundInput, SaveGatewayInput } from './model';
import * as gateways from './service/gateways';
import * as intents from './service/intents';

// Payment gateways (Units 4.5–4.6): settings need payment_provider.manage, asking a guest to pay and checking
// on it payment.collect, refunding through the gateway payment.refund (blocked while impersonating).

export const saveGateway = action(
  { name: 'payment_provider.save', scope: 'property', permission: 'payment_provider.manage', input: SaveGatewayInput, idempotent: true },
  ({ ctx, tx, input, audit }) => gateways.saveGateway(ctx, tx, input, audit),
);

export const createPaymentIntent = action(
  { name: 'payment.intent_create', scope: 'property', permission: 'payment.collect', input: CreateIntentInput, idempotent: true },
  async ({ ctx, tx, input, audit }) => intents.createIntent(ctx, tx, input, audit, { origin: await publicOrigin() }),
);

export const checkPaymentIntent = action(
  { name: 'payment.intent_check', scope: 'property', permission: 'payment.collect', input: CheckIntentInput, idempotent: false },
  ({ ctx, tx, input, audit }) => intents.checkIntent(ctx, tx, input.intentId, audit),
);

export const refundViaGateway = action(
  { name: 'payment.gateway_refund', scope: 'property', permission: 'payment.refund', input: GatewayRefundInput, idempotent: true },
  ({ ctx, tx, input, audit }) => intents.refundViaGateway(ctx, tx, input, audit),
);
