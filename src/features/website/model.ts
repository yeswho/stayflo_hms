import * as z from 'zod';
import { isSiteSlug } from '@/libs/SiteHost';
import { SECTION_SCHEMAS, WEBSITE_TEMPLATES } from './content';

// Action inputs for Settings → Website (Unit 10.1). Pure: the editor checks the same rules before sending.

/** The photographs a browser may upload, and the limits the server checks again. */
export const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const PHOTO_MAX_BYTES = 15 * 1024 * 1024;
/** Photographs smaller than this on their long edge look soft in a hero, so they are refused. */
export const PHOTO_MIN_EDGE = 640;
/** The most photographs one property's site keeps. */
export const MEDIA_LIMIT = 60;

/** One section of the draft, saved on its own; `template` picks the draft's template. */
export const SaveWebsiteInput = z.discriminatedUnion('section', [
  z.object({ section: z.literal('template'), value: z.enum(WEBSITE_TEMPLATES) }),
  z.object({ section: z.literal('hero'), value: SECTION_SCHEMAS.hero }),
  z.object({ section: z.literal('about'), value: SECTION_SCHEMAS.about }),
  z.object({ section: z.literal('rooms'), value: SECTION_SCHEMAS.rooms }),
  z.object({ section: z.literal('gallery'), value: SECTION_SCHEMAS.gallery }),
  z.object({ section: z.literal('amenities'), value: SECTION_SCHEMAS.amenities }),
  z.object({ section: z.literal('policies'), value: SECTION_SCHEMAS.policies }),
  z.object({ section: z.literal('contact'), value: SECTION_SCHEMAS.contact }),
  z.object({ section: z.literal('seo'), value: SECTION_SCHEMAS.seo }),
]);
export type SaveWebsiteData = z.infer<typeof SaveWebsiteInput>;

/** Publishes the draft the editor showed: `draftSavedAt` is its last save, so a draft changed since is not published unseen. */
export const PublishWebsiteInput = z.object({ draftSavedAt: z.iso.datetime({ offset: true }).nullable() });

export const UnpublishWebsiteInput = z.object({});

/** The site's address, `{slug}.<SITE_DOMAIN>` (Unit 10.2). */
export const SetSiteAddressInput = z.object({
  slug: z.string().trim().toLowerCase().refine(isSiteSlug, 'invalid'),
});

/** How the site takes bookings (Unit 10.3): whether a guest may book now and pay at the hotel. */
export const SetBookingInput = z.object({ payAtHotel: z.boolean() });

export const PhotoUploadInput = z.object({
  contentType: z.enum(PHOTO_TYPES),
  bytes: z.number().int().min(1).max(PHOTO_MAX_BYTES),
});

export const AddPhotoInput = z.object({ key: z.string().min(1).max(300) });

export const RemovePhotoInput = z.object({ mediaId: z.uuid() });
