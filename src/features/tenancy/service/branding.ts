import type { BrandingData, PrintBranding } from '../brandingModel';
import type { OrganizationBranding } from '../schema';
import type { AuditEntry } from '@/server/audit';
import type { DbExecutor } from '@/server/db';
import { Buffer } from 'node:buffer';
import { eq, sql } from 'drizzle-orm';
import { DomainError } from '@/server/errors';
import { getObjectBytes, isOwnKey, parseRef } from '@/server/storage';
import { NO_PRINT_BRANDING } from '../brandingModel';
import { organization } from '../schema';
import 'server-only';

// White-label branding (Unit 7.4, ARCHITECTURE §8.7). The logo is a private object under the group's prefix
// (`org/{org}/org_logo/…`); documents inline it as a data URI, and the app header reads it through
// /dashboard/branding/logo, so it is never public.

type Audit = (entry: AuditEntry) => Promise<void>;

const groupScope = (orgId: string) => ({ orgId, propertyId: null });

/** The image type the file's first bytes say it is, or null. The upload's declared type isn't trusted. */
function sniffImage(bytes: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  const at = (offset: number, ...expected: number[]) => expected.every((byte, i) => bytes[offset + i] === byte);
  if (at(0, 0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)) {
    return 'image/png';
  }
  if (at(0, 0xFF, 0xD8, 0xFF)) {
    return 'image/jpeg';
  }
  if (at(0, 0x52, 0x49, 0x46, 0x46) && at(8, 0x57, 0x45, 0x42, 0x50)) {
    return 'image/webp';
  }
  return null;
}

/** The logo's bytes and real type; null when there is none or it can't be read (storage down, file gone). */
export async function readLogo(orgId: string, logoKey: string | undefined | null) {
  if (!logoKey || !isOwnKey(groupScope(orgId), 'org_logo', logoKey)) {
    return null;
  }
  try {
    const bytes = await getObjectBytes(groupScope(orgId), 'org_logo', logoKey);
    const type = sniffImage(bytes);
    return type ? { bytes, type } : null;
  } catch {
    // Shared by the app and the worker, which log under different roots: the settings page's preview,
    // read through the same function, is where a missing logo shows
    return null;
  }
}

async function lockBranding(tx: DbExecutor, orgId: string): Promise<OrganizationBranding> {
  const [row] = await tx.select({ branding: organization.branding }).from(organization).where(eq(organization.id, orgId)).for('update');
  if (!row) {
    throw new DomainError('NOT_FOUND', 'This organization is not set up yet.');
  }
  return row.branding ?? {};
}

/**
 * Saves the group's branding as a whole. A new logo must be an upload under the group's own prefix whose
 * bytes really are a PNG, JPEG or WebP image; the colour and footer rules are in BrandingInput.
 */
export async function updateBranding(ctx: { orgId: string }, tx: DbExecutor, input: BrandingData, audit: Audit) {
  const before = await lockBranding(tx, ctx.orgId);

  if (input.logoKey !== null && input.logoKey !== before.logoKey) {
    if (!isOwnKey(groupScope(ctx.orgId), 'org_logo', input.logoKey)) {
      throw new DomainError('VALIDATION_ERROR', 'This logo was not uploaded for your organization.', { fieldErrors: { logoKey: ['foreign'] } });
    }
    let bytes: Uint8Array;
    try {
      bytes = await getObjectBytes(groupScope(ctx.orgId), 'org_logo', input.logoKey);
    } catch {
      throw new DomainError('VALIDATION_ERROR', 'The logo upload did not finish. Upload it again.', { fieldErrors: { logoKey: ['missing'] } });
    }
    // The extension in the key comes from the declared type; the bytes must agree with it
    const declared = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }[parseRef(input.logoKey).key.split('.').pop() ?? ''];
    if (!declared || sniffImage(bytes) !== declared) {
      throw new DomainError('VALIDATION_ERROR', 'The logo must be a PNG, JPEG or WebP image.', { fieldErrors: { logoKey: ['type'] } });
    }
  }

  const after: OrganizationBranding = {
    ...(input.logoKey ? { logoKey: input.logoKey } : {}),
    ...(input.primaryColor ? { primaryColor: input.primaryColor } : {}),
    ...(input.invoiceFooter ? { invoiceFooter: input.invoiceFooter } : {}),
  };
  await tx.update(organization).set({ branding: after, updatedAt: sql`now()` }).where(eq(organization.id, ctx.orgId));
  await audit({ action: 'branding.update', entityType: 'organization', entityId: ctx.orgId, before, after });
  return { hasLogo: Boolean(after.logoKey), primaryColor: after.primaryColor ?? null, invoiceFooter: after.invoiceFooter ?? null };
}

/** The group's stored branding, as saved. */
export async function loadBranding(tx: DbExecutor, orgId: string): Promise<OrganizationBranding> {
  const [row] = await tx.select({ branding: organization.branding }).from(organization).where(eq(organization.id, orgId));
  return row?.branding ?? {};
}

/**
 * The branding a printed document carries (invoice print view and PDF, Unit 7.4): read when the document is
 * rendered, so a reprint shows the current logo. A logo that can't be read is left out rather than failing
 * the document.
 */
export async function loadPrintBranding(tx: DbExecutor, orgId: string): Promise<PrintBranding> {
  const branding = await loadBranding(tx, orgId);
  if (!branding.logoKey && !branding.primaryColor && !branding.invoiceFooter) {
    return NO_PRINT_BRANDING;
  }
  const logo = await readLogo(orgId, branding.logoKey);
  return {
    logoDataUri: logo ? `data:${logo.type};base64,${Buffer.from(logo.bytes).toString('base64')}` : null,
    primaryColor: branding.primaryColor ?? null,
    footer: branding.invoiceFooter ?? null,
  };
}
