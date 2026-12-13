import type { AvailabilityResult } from './availability';
import type { AvailabilitySearch } from './model';
import type { TenantContext } from '@/server/tenant';
import { withTenant } from '@/server/db';
import { availabilityIn, rangeRefusal } from './availability';
import 'server-only';

// The availability page read (PRD FR-4.5) in its own transaction. Kept out of availability.ts, which the booking
// service (and through it the worker) imports: only app code may open the app's database (src/server/db.ts).

export function searchAvailability(ctx: TenantContext, search: AvailabilitySearch): Promise<AvailabilityResult> {
  const refused = rangeRefusal(ctx, search);
  return refused ? Promise.resolve(refused) : withTenant(ctx, tx => availabilityIn(tx, ctx, search));
}
