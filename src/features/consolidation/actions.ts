'use server';

import { action } from '@/server/action';
import { dateInTimeZone } from '@/utils/BusinessDate';
import { DeleteFxRateInput, FetchNrbRatesInput, SaveFxRateInput, SaveGroupSettingsInput } from './model';
import * as rates from './service/rates';

// Group consolidation (Unit 11.4) is group-level (/dashboard/consolidation): org-scoped actions, the org
// admin's only (group.fx.manage, PRD §3).

export const saveGroupSettings = action(
  { name: 'group.settings.save', scope: 'org', permission: 'group.fx.manage', input: SaveGroupSettingsInput },
  // NRB's days are Kathmandu's: the backfill ends on today there
  ({ ctx, tx, input, audit }) => rates.saveGroupSettings(ctx, tx, input, audit, dateInTimeZone(new Date(), 'Asia/Kathmandu')),
);

export const saveFxRate = action(
  { name: 'fx.rate.save', scope: 'org', permission: 'group.fx.manage', input: SaveFxRateInput },
  ({ ctx, tx, input, audit }) => rates.saveFxRate(ctx, tx, input, audit),
);

export const deleteFxRate = action(
  { name: 'fx.rate.delete', scope: 'org', permission: 'group.fx.manage', input: DeleteFxRateInput },
  ({ ctx, tx, input, audit }) => rates.deleteFxRate(ctx, tx, input, audit),
);

export const fetchNrbRates = action(
  { name: 'fx.nrb.fetch', scope: 'org', permission: 'group.fx.manage', input: FetchNrbRatesInput, idempotent: true },
  ({ ctx, tx, input, audit }) => rates.requestNrbRates(ctx, tx, input, audit),
);
