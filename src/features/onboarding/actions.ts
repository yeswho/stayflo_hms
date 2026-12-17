'use server';

import { action } from '@/server/action';
import { CompleteSetupInput, SetBaseRateInput } from './model';
import * as setup from './service/setup';

// Setup wizard writes (/dashboard/setup, Unit 7.2). Its other steps call the regular property, room type and
// room actions; these two exist because the wizard's step is shaped differently from those pages.

export const setBaseRate = action(
  { name: 'onboarding.set_base_rate', scope: 'property', permission: 'rates.manage', input: SetBaseRateInput },
  ({ ctx, tx, input, audit }) => setup.setBaseRate(ctx, tx, input, audit),
);

export const completeSetup = action(
  { name: 'onboarding.complete', scope: 'property', permission: 'property.settings.manage', input: CompleteSetupInput },
  ({ ctx, tx, audit }) => setup.completeSetup(ctx, tx, audit),
);
