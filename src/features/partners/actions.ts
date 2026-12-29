'use server';

import { action } from '@/server/action';
import { getBaseUrl } from '@/utils/Helpers';
import { InvitePartnerInput, RevokePartnerInput, SetAccountPlansInput } from './model';
import * as access from './service/access';

// The partner portal's staff side (Unit 12.2, FR-24.2), on a company account's page: who may sign in, and
// which plans the account books there.

/** Invites someone at the account to its portal and emails them the link. */
export const invitePartner = action(
  { name: 'partner.invite', scope: 'property', permission: 'city_ledger.manage', input: InvitePartnerInput },
  ({ ctx, tx, input, audit }) => access.invitePartner(ctx, tx, input, audit, { portalUrl: new URL('/portal', getBaseUrl()).toString() }),
);

/** Ends someone's access to the portal at once. */
export const revokePartner = action(
  { name: 'partner.revoke', scope: 'property', permission: 'city_ledger.manage', input: RevokePartnerInput },
  ({ ctx, tx, input, audit }) => access.revokePartner(ctx, tx, input, audit),
);

/** Sets the plans the account books in its portal. */
export const setAccountPlans = action(
  { name: 'partner.rate_plans', scope: 'property', permission: 'city_ledger.manage', input: SetAccountPlansInput },
  ({ ctx, tx, input, audit }) => access.setAccountPlans(ctx, tx, input, audit),
);
