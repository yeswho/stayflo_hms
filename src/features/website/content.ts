import * as z from 'zod';

// The direct booking website's content (Unit 10.1, FR-22.1, ARCHITECTURE §7.6). Pure and shared by the editor
// (browser), the service and the templates. Stored as `website.content` (the draft) and
// `website.published_content` (what the public site shows), always at CONTENT_VERSION: older stored
// versions are upgraded when read, through CONTENT_MIGRATIONS, and a version newer than this code is refused.
//
// Every field has a default, so an empty object is a valid site: the templates fall back to the property's
// own name, address and times and to its live room types, and leave out a section with nothing to show.

export const CONTENT_VERSION = 1;

export const WEBSITE_TEMPLATES = ['classic', 'horizon', 'courtyard'] as const;
export type WebsiteTemplate = (typeof WEBSITE_TEMPLATES)[number];

/** The languages a site is written in: the app's locales. */
export type SiteLanguage = 'en' | 'ne';

/** What a hotel can say it offers. Labels are translated (Website.amenity_*), so the list is fixed. */
export const AMENITIES = [
  'wifi',
  'parking',
  'breakfast',
  'restaurant',
  'room_service',
  'hot_water',
  'air_conditioning',
  'heating',
  'airport_pickup',
  'laundry',
  'garden',
  'rooftop',
  'mountain_view',
  'lake_view',
  'family_rooms',
  'accessible',
  'pets_allowed',
  'power_backup',
] as const;

/** Limits shared by the editor's counters and the schema. */
export const LIMITS = {
  headline: 90,
  tagline: 200,
  title: 90,
  body: 3000,
  roomDescription: 600,
  alt: 160,
  policy: 800,
  address: 240,
  seoTitle: 70,
  seoDescription: 160,
  rooms: 30,
  gallery: 24,
  phone: 30,
  email: 254,
} as const;

const text = (max: number) => z.string().trim().max(max).default('');

/** One string in each language. A missing language is empty, and the site falls back to the other one. */
const Localized = (max: number) => z.object({ en: text(max), ne: text(max) }).default({ en: '', ne: '' });
export type LocalizedText = { en: string; ne: string };

const ImageRefSchema = z.object({ mediaId: z.uuid(), alt: Localized(LIMITS.alt) });
export type ImageRef = z.infer<typeof ImageRefSchema>;

const unique = <T>(items: T[]) => new Set(items).size === items.length;

const HeroSection = z.object({
  headline: Localized(LIMITS.headline),
  tagline: Localized(LIMITS.tagline),
  image: ImageRefSchema.nullable().default(null),
}).default({ headline: { en: '', ne: '' }, tagline: { en: '', ne: '' }, image: null });

const AboutSection = z.object({
  title: Localized(LIMITS.title),
  body: Localized(LIMITS.body),
  image: ImageRefSchema.nullable().default(null),
}).default({ title: { en: '', ne: '' }, body: { en: '', ne: '' }, image: null });

const RoomShownSchema = z.object({
  roomTypeId: z.uuid(),
  description: Localized(LIMITS.roomDescription),
  image: ImageRefSchema.nullable().default(null),
});

/** The room types the site shows, in order. Empty: every active room type, by its own order, with no text. */
const RoomsSection = z.array(RoomShownSchema).max(LIMITS.rooms).refine(rooms => unique(rooms.map(room => room.roomTypeId)), 'duplicate').default([]);

const GallerySection = z.array(ImageRefSchema).max(LIMITS.gallery).refine(images => unique(images.map(image => image.mediaId)), 'duplicate').default([]);

const AmenitiesSection = z.array(z.enum(AMENITIES)).refine(unique, 'duplicate').default([]);

/** Check-in and check-out times are the property's own (Settings → Property), never repeated here. */
const PoliciesSection = z.object({
  cancellation: Localized(LIMITS.policy),
  children: Localized(LIMITS.policy),
  pets: Localized(LIMITS.policy),
  other: Localized(LIMITS.policy),
}).default({ cancellation: { en: '', ne: '' }, children: { en: '', ne: '' }, pets: { en: '', ne: '' }, other: { en: '', ne: '' } });

const PHONE = /^\+?[\d\s()-]{6,30}$/;

const ContactSection = z.object({
  phone: z.string().trim().max(LIMITS.phone).refine(value => value === '' || PHONE.test(value), 'phone').default(''),
  email: z.union([z.literal(''), z.email().max(LIMITS.email)]).default(''),
  /** Overrides the property's address on the site; empty uses the property's (street and district only). */
  address: Localized(LIMITS.address),
}).default({ phone: '', email: '', address: { en: '', ne: '' } });

const SeoSection = z.object({
  title: Localized(LIMITS.seoTitle),
  description: Localized(LIMITS.seoDescription),
}).default({ title: { en: '', ne: '' }, description: { en: '', ne: '' } });

export const SECTION_SCHEMAS = {
  hero: HeroSection,
  about: AboutSection,
  rooms: RoomsSection,
  gallery: GallerySection,
  amenities: AmenitiesSection,
  policies: PoliciesSection,
  contact: ContactSection,
  seo: SeoSection,
} as const;
export type SectionName = keyof typeof SECTION_SCHEMAS;

export const WebsiteContentSchema = z.object({
  version: z.literal(CONTENT_VERSION),
  ...SECTION_SCHEMAS,
});
export type WebsiteContent = z.infer<typeof WebsiteContentSchema>;

/** An empty site at the current version. */
export function emptyContent(): WebsiteContent {
  return WebsiteContentSchema.parse({ version: CONTENT_VERSION });
}

/** A migration turns stored content of version `from` into version `from + 1`. */
export type ContentMigration = { from: number; up: (content: Record<string, unknown>) => Record<string, unknown> };

/** Upgrades from older stored versions, in order. None yet: version 1 is the first. */
const CONTENT_MIGRATIONS: readonly ContentMigration[] = [];

export class ContentVersionError extends Error {}

/**
 * Stored content brought up to `target` through `migrations`, not yet checked against the schema. Content
 * without a version, with a version this code has no path from, or newer than `target` throws
 * ContentVersionError.
 */
export function migrateContent(raw: unknown, migrations: readonly ContentMigration[] = CONTENT_MIGRATIONS, target: number = CONTENT_VERSION): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new ContentVersionError('Website content is not an object');
  }
  let content = raw as Record<string, unknown>;
  const stored = content.version;
  if (typeof stored !== 'number' || !Number.isInteger(stored) || stored < 1) {
    throw new ContentVersionError('Website content has no version');
  }
  let version = stored;
  if (version > target) {
    throw new ContentVersionError(`Website content version ${version} is newer than this code (${target})`);
  }
  while (version < target) {
    const from: number = version;
    const step = migrations.find(migration => migration.from === from);
    if (!step) {
      throw new ContentVersionError(`No migration from website content version ${from}`);
    }
    content = { ...step.up(content), version: from + 1 };
    version = from + 1;
  }
  return content;
}

/** Stored content at the current version and valid: upgraded, then checked (a ZodError when still invalid). */
export function upgradeContent(raw: unknown): WebsiteContent {
  return WebsiteContentSchema.parse(migrateContent(raw));
}

/** The text in `language`, else the other language's, else ''. */
export function pick(text: LocalizedText, language: SiteLanguage): string {
  return text[language] || text[language === 'en' ? 'ne' : 'en'] || '';
}

/** Every image the content uses, for the media library's "in use" mark and its removal check. */
export function mediaInUse(content: WebsiteContent): Set<string> {
  const ids = new Set<string>();
  const add = (image: ImageRef | null) => image && ids.add(image.mediaId);
  add(content.hero.image);
  add(content.about.image);
  for (const room of content.rooms) {
    add(room.image);
  }
  for (const image of content.gallery) {
    add(image);
  }
  return ids;
}
