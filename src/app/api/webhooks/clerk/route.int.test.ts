import type { TestDb } from '@tests/support/db';
import type { NextRequest } from 'next/server';
import type { DbExecutor } from '@/server/db';
import { createSigningSecret, membershipEvent, orgEvent, signedWebhookRequest } from '@tests/support/clerk';
import { createTestDb } from '@tests/support/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { organization, orgMember } from '@/models/Schema';

// The route runs for real; only withSystem() is swapped to use the in-process PGlite database.
const holder = vi.hoisted(() => ({ testDb: undefined as TestDb | undefined }));

vi.mock('@/server/db', () => ({
  withSystem: <T>(fn: (tx: DbExecutor) => Promise<T>) => holder.testDb!.db.transaction(tx => fn(tx)),
}));

const SECRET = createSigningSecret();

describe('POST /api/webhooks/clerk', () => {
  let POST: (request: NextRequest) => Promise<Response>;

  const post = (request: Request) => POST(request as NextRequest);

  beforeAll(async () => {
    holder.testDb = await createTestDb();
    vi.stubEnv('CLERK_WEBHOOK_SIGNING_SECRET', SECRET);
    ({ POST } = await import('./route'));
  });

  beforeEach(async () => {
    await holder.testDb!.resetDb();
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await holder.testDb?.close();
  });

  it('applies a correctly signed event and reports the outcome', async () => {
    const response = await post(signedWebhookRequest(orgEvent('organization.created'), SECRET));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ outcome: 'org_upserted' });
    await expect(holder.testDb!.db.select().from(organization)).resolves.toHaveLength(1);
  });

  it('returns 200 with the same state when Svix redelivers an event', async () => {
    const event = membershipEvent('organizationMembership.created');

    await post(signedWebhookRequest(event, SECRET));
    const replay = await post(signedWebhookRequest(event, SECRET));

    expect(replay.status).toBe(200);
    await expect(holder.testDb!.db.select().from(orgMember)).resolves.toHaveLength(1);
  });

  it('rejects a request signed with another secret and writes nothing', async () => {
    const response = await post(signedWebhookRequest(orgEvent('organization.created'), createSigningSecret()));

    expect(response.status).toBe(400);
    await expect(holder.testDb!.db.select().from(organization)).resolves.toEqual([]);
  });

  it('rejects a body changed after signing', async () => {
    const signed = signedWebhookRequest(orgEvent('organization.created'), SECRET);
    const tampered = new Request(signed.url, {
      method: 'POST',
      headers: signed.headers,
      body: JSON.stringify(orgEvent('organization.created', { id: 'org_attacker' })),
    });

    expect((await post(tampered)).status).toBe(400);
  });

  it('rejects a request without Svix headers', async () => {
    const unsigned = new Request('http://localhost/api/webhooks/clerk', {
      method: 'POST',
      body: JSON.stringify(orgEvent('organization.created')),
    });

    expect((await post(unsigned)).status).toBe(400);
  });

  it('rejects a replay of a correctly signed request older than the 5-minute tolerance', async () => {
    const tenMinutesAgo = Math.floor(Date.now() / 1000) - 600;
    const response = await post(signedWebhookRequest(orgEvent('organization.created'), SECRET, { timestamp: tenMinutesAgo }));

    expect(response.status).toBe(400);
  });

  it('returns 500 when a signed event cannot be processed, so Svix retries', async () => {
    const response = await post(signedWebhookRequest({ type: 'organization.created', data: { id: 'org_x' } }, SECRET));

    expect(response.status).toBe(500);
  });
});
