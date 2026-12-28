import * as z from 'zod';
import { getWebsitePhoto } from '@/features/website/queries';
import { DomainError } from '@/server/errors';
import { can } from '@/server/rbac';
import { requireTenant } from '@/server/tenant';

// A website photograph for the site preview (Unit 10.1): the resized WebP copy, read for a signed-in editor of
// this property only. A photo's copies never change (a new photo is a new id), so the browser may keep them.
// The public site serves published photographs on its own route (Unit 10.2).

type Params = { params: Promise<{ propertySlug: string; mediaId: string; size: string }> };

const notFound = () => new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

export async function GET(_request: Request, { params }: Params) {
  const { propertySlug, mediaId, size } = await params;
  if (!z.uuid().safeParse(mediaId).success || (size !== 'large' && size !== 'small')) {
    return notFound();
  }
  let ctx;
  try {
    ctx = await requireTenant(propertySlug);
  } catch (error) {
    if (error instanceof DomainError) {
      return notFound();
    }
    throw error;
  }
  if (!can(ctx, 'property.settings.manage')) {
    return notFound();
  }
  const bytes = await getWebsitePhoto(ctx, mediaId, size);
  if (!bytes) {
    return notFound();
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': 'image/webp',
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': 'default-src \'none\'',
    },
  });
}
