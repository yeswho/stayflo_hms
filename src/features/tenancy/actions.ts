'use server';

import { action } from '@/server/action';
import { can } from '@/server/rbac';
import { newObjectKey, presignUpload, storageConfigured } from '@/server/storage';
import { requireOrgContext } from '@/server/tenant';
import { BrandingInput, LogoUploadInput } from './brandingModel';
import { CreatePropertyInput, PropertySettingsInput, SetPropertyActiveInput, SetPropertyRoleInput } from './model';
import { updateBranding as updateBrandingService } from './service/branding';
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

/**
 * Where the browser uploads a new logo: a fresh key under the group's prefix and a five-minute PUT URL signed
 * for that type and exact size. Nothing changes until `branding.update` names the key, so not an `action()`.
 * Null without permission or storage, or for a type or size not allowed.
 */
export async function requestLogoUpload(input: unknown): Promise<{ key: string; url: string } | null> {
  const parsed = LogoUploadInput.safeParse(input);
  if (!parsed.success || !(await storageConfigured())) {
    return null;
  }
  let ctx;
  try {
    ctx = await requireOrgContext();
  } catch {
    return null;
  }
  if (!can(ctx, 'org.branding.manage')) {
    return null;
  }
  const scope = { orgId: ctx.orgId, propertyId: null };
  const key = await newObjectKey(scope, 'org_logo', parsed.data.contentType);
  return key ? { key, url: await presignUpload(scope, 'org_logo', key, parsed.data.contentType, parsed.data.bytes) } : null;
}

/** Branding page (org admins): logo, colour and invoice footer, saved together. */
export const updateBranding = action(
  { name: 'branding.update', scope: 'org', permission: 'org.branding.manage', input: BrandingInput },
  ({ ctx, tx, input, audit }) => updateBrandingService(ctx, tx, input, audit),
);
