import * as z from 'zod';
import { getPublicSitePhoto } from '@/features/website/queries';
import { Env } from '@/libs/Env';

// A photograph of a published hotel website (Unit 10.2): only one the published copy shows, so the draft's and
// the library's stay private. A photo's copies never change (a new photo is a new id), so caches may keep them.

type Params = { params: Promise<{ site: string; mediaId: string; size: string }> };

const notFound = () => new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

export async function GET(_request: Request, { params }: Params) {
  const { site, mediaId, size } = await params;
  if (!Env.SITE_DOMAIN || !z.uuid().safeParse(mediaId).success || (size !== 'large' && size !== 'small')) {
    return notFound();
  }
  const bytes = await getPublicSitePhoto(site, mediaId, size);
  if (!bytes) {
    return notFound();
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      'Content-Type': 'image/webp',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': 'default-src \'none\'',
    },
  });
}
