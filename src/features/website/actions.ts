'use server';

import { Env } from '@/libs/Env';
import { domainHosting } from '@/libs/SiteHostConfig';
import { action } from '@/server/action';
import { can } from '@/server/rbac';
import { newObjectKey, presignUpload, storageConfigured } from '@/server/storage';
import { requireTenant } from '@/server/tenant';
import { AddDomainInput, CheckDomainInput, RemoveDomainInput } from './domain';
import { AddPhotoInput, PhotoUploadInput, PublishWebsiteInput, RemovePhotoInput, SaveWebsiteInput, SetBookingInput, SetSiteAddressInput, UnpublishWebsiteInput } from './model';
import { addDomain, recheckDomain, removeDomain } from './service/domains';
import { addPhoto, removePhoto } from './service/photos';
import { publishWebsite as publishWebsiteService, saveWebsiteSection, setSiteAddress, setSiteBooking, unpublishWebsite as unpublishWebsiteService } from './service/website';

// Settings → Website (Unit 10.1, ARCHITECTURE §7.6): property settings, so `property.settings.manage` (GM, org admin).

/** Saves one section of the draft, or its template. */
export const saveWebsite = action(
  { name: 'website.save', scope: 'property', permission: 'property.settings.manage', input: SaveWebsiteInput },
  ({ ctx, tx, input, audit }) => saveWebsiteSection(ctx, tx, input, audit),
);

/** Sets the site's address, its subdomain (Unit 10.2). Needed to publish. */
export const setWebsiteAddress = action(
  { name: 'website.set_address', scope: 'property', permission: 'property.settings.manage', input: SetSiteAddressInput },
  ({ ctx, tx, input, audit }) => setSiteAddress(ctx, tx, input, audit),
);

/** Whether guests may book on the site and pay at the hotel (Unit 10.3). Applies at once. */
export const setWebsiteBooking = action(
  { name: 'website.set_booking', scope: 'property', permission: 'property.settings.manage', input: SetBookingInput },
  ({ ctx, tx, input, audit }) => setSiteBooking(ctx, tx, input, audit),
);

/** Connects the hotel's own domain (Unit 10.4): `pending` while the worker checks its DNS. One per property. */
export const addWebsiteDomain = action(
  { name: 'website.domain.add', scope: 'property', permission: 'property.settings.manage', input: AddDomainInput },
  ({ ctx, tx, input, audit }) => addDomain(ctx, tx, input, audit, { siteDomain: Env.SITE_DOMAIN, hosting: domainHosting() }),
);

/** Checks the domain's DNS again now; a failed domain gets a fresh window. */
export const checkWebsiteDomain = action(
  { name: 'website.domain.check', scope: 'property', permission: 'property.settings.manage', input: CheckDomainInput },
  ({ ctx, tx, audit }) => recheckDomain(ctx, tx, audit, { hosting: domainHosting() }),
);

/** Removes the domain: the site is served on its subdomain again at once. */
export const removeWebsiteDomain = action(
  { name: 'website.domain.remove', scope: 'property', permission: 'property.settings.manage', input: RemoveDomainInput },
  ({ ctx, tx, audit }) => removeDomain(ctx, tx, audit, { hosting: domainHosting() }),
);

/** Publishes the draft: the public site at its address shows this copy. */
export const publishWebsite = action(
  { name: 'website.publish', scope: 'property', permission: 'property.settings.manage', input: PublishWebsiteInput },
  ({ ctx, tx, input, audit }) => publishWebsiteService(ctx, tx, input, audit),
);

/** Takes the public site off line, keeping the published copy. */
export const unpublishWebsite = action(
  { name: 'website.unpublish', scope: 'property', permission: 'property.settings.manage', input: UnpublishWebsiteInput },
  ({ ctx, tx, audit }) => unpublishWebsiteService(ctx, tx, audit),
);

/** Adds an uploaded photograph to the library: checked, resized to two WebP copies without metadata. */
export const addWebsitePhoto = action(
  { name: 'website.media.add', scope: 'property', permission: 'property.settings.manage', input: AddPhotoInput },
  ({ ctx, tx, input, audit }) => addPhoto(ctx, tx, input, audit),
);

/** Removes a photograph the draft and the published site no longer use. */
export const removeWebsitePhoto = action(
  { name: 'website.media.remove', scope: 'property', permission: 'property.settings.manage', input: RemovePhotoInput },
  ({ ctx, tx, input, audit }) => removePhoto(ctx, tx, input, audit),
);

/**
 * Where the browser uploads a photograph: a fresh key under the property's prefix and a five-minute PUT URL
 * signed for that type and exact size. Nothing changes until `website.media.add` names the key, so not an
 * `action()`. Null without permission or storage, or for a type or size not allowed.
 */
export async function requestWebsitePhotoUpload(call: { propertySlug: string; propertyId: string; input: unknown }): Promise<{ key: string; url: string } | null> {
  const parsed = PhotoUploadInput.safeParse(call.input);
  if (!parsed.success || typeof call.propertySlug !== 'string' || !(await storageConfigured())) {
    return null;
  }
  let ctx;
  try {
    ctx = await requireTenant(call.propertySlug);
  } catch {
    return null;
  }
  if (ctx.propertyId !== call.propertyId || !can(ctx, 'property.settings.manage')) {
    return null;
  }
  const scope = { orgId: ctx.orgId, propertyId: ctx.propertyId };
  const key = await newObjectKey(scope, 'website_upload', parsed.data.contentType);
  return key ? { key, url: await presignUpload(scope, 'website_upload', key, parsed.data.contentType, parsed.data.bytes) } : null;
}
