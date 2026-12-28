import type { WebsiteContent } from '../content';
import type { SaveWebsiteData } from '../model';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { roomType, website, websiteMedia } from '@/models/Schema';
import { DomainError } from '@/server/errors';
import { emptyContent, mediaInUse, upgradeContent, WebsiteContentSchema } from '../content';
import 'server-only';

// The site's draft, its publication and the published copy (Unit 10.1, ARCHITECTURE §7.6). The editor saves one
// section at a time; publishing copies the whole draft, so the public site never shows half an edit.

type Audit = (entry: AuditEntry) => Promise<void>;
type Ctx = { orgId: string; propertyId: string; userId: string };

type SiteRow = typeof website.$inferSelect;

/** The property's site row, locked for this transaction; created (empty, classic) when it has none yet. */
async function lockSite(tx: DbExecutor, ctx: Ctx): Promise<SiteRow> {
  const [row] = await tx.select().from(website).where(eq(website.propertyId, ctx.propertyId)).for('update');
  if (row) {
    return row;
  }
  // Two editors saving the first section at once: one inserts, the other waits and reads that row
  await tx.insert(website).values({ orgId: ctx.orgId, propertyId: ctx.propertyId, content: emptyContent(), updatedBy: ctx.userId }).onConflictDoNothing();
  const [created] = await tx.select().from(website).where(eq(website.propertyId, ctx.propertyId)).for('update');
  return created!;
}

/** Every photograph and room type the content names must be this property's. */
async function checkReferences(tx: DbExecutor, ctx: Ctx, content: WebsiteContent) {
  const photos = [...mediaInUse(content)];
  if (photos.length > 0) {
    const found = await tx.select({ id: websiteMedia.id }).from(websiteMedia).where(and(eq(websiteMedia.propertyId, ctx.propertyId), inArray(websiteMedia.id, photos)));
    if (found.length !== photos.length) {
      throw new DomainError('VALIDATION_ERROR', 'A photo on this page was removed. Choose another one.', { fieldErrors: { image: ['missing'] } });
    }
  }
  const types = content.rooms.map(room => room.roomTypeId);
  if (types.length > 0) {
    const found = await tx.select({ id: roomType.id }).from(roomType).where(and(eq(roomType.propertyId, ctx.propertyId), inArray(roomType.id, types)));
    if (found.length !== types.length) {
      throw new DomainError('VALIDATION_ERROR', 'A room type on this page is not this property\'s.', { fieldErrors: { rooms: ['room_type'] } });
    }
  }
}

const savedAt = (row: SiteRow) => row.updatedAt.toISOString();

/**
 * Saves one section of the draft (or its template). The published site does not change until `publishWebsite`.
 * Returns the section as stored.
 */
export async function saveWebsiteSection(ctx: Ctx, tx: DbExecutor, input: SaveWebsiteData, audit: Audit) {
  const row = await lockSite(tx, ctx);
  const content = upgradeContent(row.content);

  if (input.section === 'template') {
    const [updated] = await tx.update(website).set({ template: input.value, updatedBy: ctx.userId, updatedAt: sql`now()` }).where(eq(website.id, row.id)).returning();
    await audit({ action: 'website.save', entityType: 'website', entityId: row.id, before: { template: row.template }, after: { template: input.value } });
    return { savedAt: savedAt(updated!), value: input.value };
  }

  const next = WebsiteContentSchema.parse({ ...content, [input.section]: input.value });
  await checkReferences(tx, ctx, next);
  const [updated] = await tx.update(website).set({ content: next, updatedBy: ctx.userId, updatedAt: sql`now()` }).where(eq(website.id, row.id)).returning();
  await audit({ action: 'website.save', entityType: 'website', entityId: row.id, before: { [input.section]: content[input.section] }, after: { [input.section]: next[input.section] } });
  // The section as stored (trimmed, defaults filled), so the editor shows what the site will
  return { savedAt: savedAt(updated!), value: next[input.section] };
}

/**
 * Publishes the draft as it is: the public site shows this copy until the next publish. Refused when the draft
 * was saved after the editor last read it (someone else's edit would go live unseen).
 */
export async function publishWebsite(ctx: Ctx, tx: DbExecutor, input: { draftSavedAt: string | null }, audit: Audit) {
  const row = await lockSite(tx, ctx);
  if (input.draftSavedAt !== null && new Date(input.draftSavedAt).getTime() !== row.updatedAt.getTime()) {
    throw new DomainError('CONFLICT', 'The draft was changed since you opened it. Reload to see the change before publishing.');
  }
  if (!row.slug) {
    throw new DomainError('VALIDATION_ERROR', 'Choose the site\'s web address before publishing.', { fieldErrors: { slug: ['required'] } });
  }
  const content = upgradeContent(row.content);
  await checkReferences(tx, ctx, content);
  const [updated] = await tx.update(website).set({
    published: true,
    publishedTemplate: row.template,
    publishedContent: content,
    publishedAt: sql`now()`,
    publishedBy: ctx.userId,
  }).where(eq(website.id, row.id)).returning();
  await audit({
    action: 'website.publish',
    entityType: 'website',
    entityId: row.id,
    before: { published: row.published, publishedAt: row.publishedAt?.toISOString() ?? null, template: row.publishedTemplate },
    after: { published: true, publishedAt: updated!.publishedAt!.toISOString(), template: row.template },
  });
  return { publishedAt: updated!.publishedAt!.toISOString() };
}

/**
 * Sets the site's address. A published site moves to it at once: the old address stops answering in the same
 * commit. Another hotel's address is refused by the unique index (CONFLICT, `slug: taken`).
 */
export async function setSiteAddress(ctx: Ctx, tx: DbExecutor, input: { slug: string }, audit: Audit) {
  const row = await lockSite(tx, ctx);
  if (row.slug === input.slug) {
    return { slug: input.slug };
  }
  await tx.update(website).set({ slug: input.slug }).where(eq(website.id, row.id));
  await audit({ action: 'website.set_address', entityType: 'website', entityId: row.id, before: { slug: row.slug }, after: { slug: input.slug } });
  return { slug: input.slug };
}

/** Lets guests book on the site and pay at the hotel, or not (Unit 10.3). Applies at once, draft or not. */
export async function setSiteBooking(ctx: Ctx, tx: DbExecutor, input: { payAtHotel: boolean }, audit: Audit) {
  const row = await lockSite(tx, ctx);
  if (row.payAtHotel !== input.payAtHotel) {
    await tx.update(website).set({ payAtHotel: input.payAtHotel }).where(eq(website.id, row.id));
  }
  await audit({ action: 'website.set_booking', entityType: 'website', entityId: row.id, before: { payAtHotel: row.payAtHotel }, after: { payAtHotel: input.payAtHotel } });
  return { payAtHotel: input.payAtHotel };
}

/** Takes the public site off line. The published copy is kept for the next publish. */
export async function unpublishWebsite(ctx: Ctx, tx: DbExecutor, audit: Audit) {
  const [row] = await tx.select().from(website).where(eq(website.propertyId, ctx.propertyId)).for('update');
  if (!row?.published) {
    throw new DomainError('CONFLICT', 'The site is not published.');
  }
  await tx.update(website).set({ published: false }).where(eq(website.id, row.id));
  await audit({ action: 'website.unpublish', entityType: 'website', entityId: row.id, before: { published: true }, after: { published: false } });
  return { published: false };
}

export type SiteState = {
  template: SiteRow['template'];
  /** The site's address; null until one is chosen. */
  slug: string | null;
  content: WebsiteContent;
  /** null before the first save. */
  savedAt: string | null;
  published: boolean;
  publishedAt: string | null;
  publishedTemplate: SiteRow['publishedTemplate'];
  publishedContent: WebsiteContent | null;
  /** The draft differs from what the public site shows. */
  unpublishedChanges: boolean;
  /** Guests may book on the site and pay at the hotel (Unit 10.3). */
  payAtHotel: boolean;
};

/** The property's site as stored, at the current content version. A property without one gets the empty draft. */
export async function loadSite(tx: DbExecutor, propertyId: string): Promise<SiteState> {
  const [row] = await tx.select().from(website).where(eq(website.propertyId, propertyId));
  if (!row) {
    return { template: 'classic', slug: null, content: emptyContent(), savedAt: null, published: false, publishedAt: null, publishedTemplate: null, publishedContent: null, unpublishedChanges: false, payAtHotel: false };
  }
  const content = upgradeContent(row.content);
  const publishedContent = row.publishedContent ? upgradeContent(row.publishedContent) : null;
  return {
    template: row.template,
    slug: row.slug,
    content,
    savedAt: savedAt(row),
    published: row.published,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    publishedTemplate: row.publishedTemplate,
    publishedContent,
    unpublishedChanges: publishedContent !== null && (row.template !== row.publishedTemplate || JSON.stringify(content) !== JSON.stringify(publishedContent)),
    payAtHotel: row.payAtHotel,
  };
}
