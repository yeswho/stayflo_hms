'use server';

import { action } from '@/server/action';
import { CreatePropertyInput, PropertySettingsInput, SetPropertyActiveInput, SetPropertyRoleInput } from './model';
import {
  createProperty as createPropertyService,
  setPropertyActive as setPropertyActiveService,
  updatePropertySettings as updatePropertySettingsService,
} from './service/properties';
import { setPropertyRole as setPropertyRoleService } from './service/staff';

/** Staff page: grant, change or revoke a user's role on one property. */
export const setPropertyRole = action(
  { name: 'staff.set_property_role', scope: 'org', permission: 'staff.manage', input: SetPropertyRoleInput },
  ({ ctx, tx, input, audit }) => setPropertyRoleService(ctx, tx, input, audit),
);

/** Properties page: org admins create a property; its first business day opens at once. */
export const createProperty = action(
  { name: 'property.create', scope: 'org', permission: 'property.settings.manage', input: CreatePropertyInput, idempotent: true },
  ({ ctx, tx, input, audit }) => createPropertyService(ctx, tx, input, audit),
);

/** Property settings page (GM or org admin). */
export const updatePropertySettings = action(
  { name: 'property.update_settings', scope: 'property', permission: 'property.settings.manage', input: PropertySettingsInput },
  ({ ctx, tx, input, audit }) => updatePropertySettingsService(ctx, tx, input, audit),
);

/** Properties page: org admins deactivate or reactivate a property. */
export const setPropertyActive = action(
  { name: 'property.set_active', scope: 'org', permission: 'property.settings.manage', input: SetPropertyActiveInput },
  ({ ctx, tx, input, audit }) => setPropertyActiveService(ctx, tx, input, audit),
);
