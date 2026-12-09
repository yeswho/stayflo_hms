'use server';

import { action } from '@/server/action';
import { ChangeTaxRateInput, CreateAccountInput, CreateChargeCodeInput, CreateTaxCodeInput, PostJournalInput, SeedDefaultsInput, UpdateAccountInput, UpdateChargeCodeInput, UpdateTaxCodeInput } from './model';
import * as journal from './service/journal';
import * as settings from './service/settings';

// Accounting settings (/dashboard/[propertySlug]/settings/accounting, Unit 4.1): accounting.manage (PRD §3).

const manage = { scope: 'property', permission: 'accounting.manage', idempotent: true } as const;

export const seedAccountingDefaults = action(
  { name: 'accounting.seed_defaults', ...manage, input: SeedDefaultsInput },
  ({ ctx, tx, audit }) => settings.seedDefaults(ctx, tx, audit),
);

export const createAccount = action(
  { name: 'account.create', ...manage, input: CreateAccountInput },
  ({ ctx, tx, input, audit }) => settings.createAccount(ctx, tx, input, audit),
);

export const updateAccount = action(
  { name: 'account.update', ...manage, input: UpdateAccountInput },
  ({ ctx, tx, input, audit }) => settings.updateAccount(ctx, tx, input, audit),
);

export const createChargeCode = action(
  { name: 'charge_code.create', ...manage, input: CreateChargeCodeInput },
  ({ ctx, tx, input, audit }) => settings.createChargeCode(ctx, tx, input, audit),
);

export const updateChargeCode = action(
  { name: 'charge_code.update', ...manage, input: UpdateChargeCodeInput },
  ({ ctx, tx, input, audit }) => settings.updateChargeCode(ctx, tx, input, audit),
);

export const createTaxCode = action(
  { name: 'tax_code.create', ...manage, input: CreateTaxCodeInput },
  ({ ctx, tx, input, audit }) => settings.createTaxCode(ctx, tx, input, audit),
);

export const updateTaxCode = action(
  { name: 'tax_code.update', ...manage, input: UpdateTaxCodeInput },
  ({ ctx, tx, input, audit }) => settings.updateTaxCode(ctx, tx, input, audit),
);

export const changeTaxRate = action(
  { name: 'tax_code.change_rate', ...manage, input: ChangeTaxRateInput },
  ({ ctx, tx, input, audit }) => settings.changeTaxRate(ctx, tx, input, audit),
);

/** Posts every waiting day's folio postings to the journal, through today (Unit 4.7). */
export const postJournal = action(
  { name: 'journal.post', ...manage, input: PostJournalInput },
  ({ ctx, tx, audit }) => journal.journalizeThrough(tx, ctx, ctx.businessDate, audit),
);
