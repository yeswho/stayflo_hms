'use server';

import { action } from '@/server/action';
import { AddWindowInput, CreateHouseAccountInput, PostChargeInput, ReversePostingInput } from './model';
import * as ledger from './service/ledger';

// Folios (Unit 4.2): on the reservation page and /house-accounts. Posting needs folio.post, reversing
// folio.reverse (PRD §3).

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
