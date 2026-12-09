import { headers } from 'next/headers';
import { Env } from '@/libs/Env';
import 'server-only';

/**
 * The app's public origin: NEXT_PUBLIC_APP_URL, else this request's own (behind a proxy, its forwarded
 * host). Used for URLs a gateway sends guests or notifications to.
 */
export async function publicOrigin(): Promise<string> {
  if (Env.NEXT_PUBLIC_APP_URL) {
    return Env.NEXT_PUBLIC_APP_URL.replace(/\/$/, '');
  }
  const list = await headers();
  const host = list.get('x-forwarded-host') ?? list.get('host') ?? 'localhost:3000';
  const proto = list.get('x-forwarded-proto') ?? (host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https');
  return `${proto}://${host}`;
}
