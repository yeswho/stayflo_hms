import { Buffer } from 'node:buffer';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';

// Builders for Clerk webhook payloads (only the fields the mirror reads, plus `object`) and Svix signing.

const BASE_TIME = Date.UTC(2026, 11, 1);

type OrgOverrides = { id?: string; name?: string; slug?: string | null; createdAt?: number; updatedAt?: number };

function orgData(overrides: OrgOverrides = {}) {
  return {
    object: 'organization',
    id: overrides.id ?? 'org_himalaya',
    name: overrides.name ?? 'Himalaya Hotels',
    slug: overrides.slug === undefined ? 'himalaya-hotels' : overrides.slug,
    created_at: overrides.createdAt ?? BASE_TIME,
    updated_at: overrides.updatedAt ?? BASE_TIME,
  };
}

export function orgEvent(type: 'organization.created' | 'organization.updated', overrides: OrgOverrides = {}) {
  return { type, object: 'event', data: orgData(overrides) };
}

export function orgDeletedEvent(id = 'org_himalaya') {
  return { type: 'organization.deleted', object: 'event', data: { object: 'organization', id, deleted: true } };
}

type MembershipOverrides = {
  id?: string;
  orgId?: string;
  userId?: string;
  role?: string;
  firstName?: string | null;
  lastName?: string | null;
  identifier?: string;
  createdAt?: number;
  updatedAt?: number;
};

export function membershipEvent(
  type: 'organizationMembership.created' | 'organizationMembership.updated' | 'organizationMembership.deleted',
  overrides: MembershipOverrides = {},
) {
  return {
    type,
    object: 'event',
    data: {
      object: 'organization_membership',
      id: overrides.id ?? 'orgmem_1',
      role: overrides.role ?? 'org:member',
      permissions: [],
      created_at: overrides.createdAt ?? BASE_TIME,
      updated_at: overrides.updatedAt ?? BASE_TIME,
      organization: orgData({ id: overrides.orgId }),
      public_user_data: {
        user_id: overrides.userId ?? 'user_sita',
        first_name: overrides.firstName === undefined ? 'Sita' : overrides.firstName,
        last_name: overrides.lastName === undefined ? 'Sharma' : overrides.lastName,
        identifier: overrides.identifier ?? 'sita@example.com',
        image_url: '',
        has_image: false,
      },
    },
  };
}

export const minutes = (n: number) => BASE_TIME + n * 60_000;

/** A random Svix-style signing secret (`whsec_` + base64 key). */
export function createSigningSecret() {
  return `whsec_${randomBytes(32).toString('base64')}`;
}

/** A Request signed the way Svix signs Clerk webhooks (HMAC-SHA256 over `id.timestamp.body`). */
export function signedWebhookRequest(payload: unknown, secret: string, options: { timestamp?: number } = {}) {
  const body = JSON.stringify(payload);
  const id = `msg_${randomUUID()}`;
  const timestamp = String(options.timestamp ?? Math.floor(Date.now() / 1000));
  const key = Buffer.from(secret.slice('whsec_'.length), 'base64');
  const signature = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');

  return new Request('http://localhost/api/webhooks/clerk', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'svix-id': id,
      'svix-timestamp': timestamp,
      'svix-signature': `v1,${signature}`,
    },
    body,
  });
}
