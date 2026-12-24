import { getLogo } from '@/features/tenancy/queries';
import { DomainError } from '@/server/errors';
import { requireOrgContext } from '@/server/tenant';

// The group's logo for its own staff (Unit 7.4): the app header and the registration card. The object stays
// private; this route reads it for a signed-in member of the group only. The URL carries `?v=` from the
// stored key, so a new logo is a new URL and the browser may cache each one.

const notFound = () => new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

export async function GET() {
  let ctx;
  try {
    ctx = await requireOrgContext();
  } catch (error) {
    if (error instanceof DomainError) {
      return notFound();
    }
    throw error;
  }
  const logo = await getLogo(ctx);
  if (!logo) {
    return notFound();
  }
  return new Response(new Uint8Array(logo.bytes), {
    headers: {
      // The type the bytes are, never the one declared at upload
      'Content-Type': logo.type,
      'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': 'default-src \'none\'',
    },
  });
}
