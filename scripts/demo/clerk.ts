// The demo hotel group's people in the Clerk *development* instance (docs/sales/video-series.md §9): an
// organization, Thapa Hospitality, and its staff as test users (`+clerk_test` addresses never receive mail).
// Safe to run again: it finds what already exists by email and name. Prints the ids the seed reads.
//
//   npx tsx scripts/demo/clerk.ts [extra admin user id ...]
//
// Refuses to run against a production key.

import { existsSync } from 'node:fs';

for (const file of ['.env', '.env.local']) {
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
}

const KEY = process.env.CLERK_SECRET_KEY ?? '';
if (!KEY.startsWith('sk_test_')) {
  throw new Error('The demo runs only against a Clerk development instance (sk_test_ key).');
}

export const ORG_NAME = 'Thapa Hospitality';

/**
 * The cast. `role` is the StayFlo property role the seed grants; the owner is also the Clerk org admin. The
 * free Clerk plan allows 5 members an organization, so only the people a recording signs in as (`signsIn`),
 * plus the developer's own account, join it in Clerk; the rest are staff in StayFlo's own records only.
 */
export const STAFF = [
  { key: 'thapa', firstName: 'Prakash', lastName: 'Thapa', role: 'general_manager', admin: true, signsIn: true },
  { key: 'bikash', firstName: 'Bikash', lastName: 'Shrestha', role: 'night_auditor', admin: false, signsIn: true },
  { key: 'maya', firstName: 'Maya', lastName: 'Gurung', role: 'hk_supervisor', admin: false, signsIn: true },
  { key: 'sita', firstName: 'Sita', lastName: 'Tamang', role: 'hk_attendant', admin: false, signsIn: true },
  { key: 'anil', firstName: 'Anil', lastName: 'Lama', role: 'front_desk', admin: false, signsIn: false },
  { key: 'ramila', firstName: 'Ramila', lastName: 'Magar', role: 'hk_attendant', admin: false, signsIn: false },
  { key: 'dipak', firstName: 'Dipak', lastName: 'Rai', role: 'kitchen_staff', admin: false, signsIn: false },
  { key: 'suman', firstName: 'Suman', lastName: 'Karki', role: 'waiter', admin: false, signsIn: false },
] as const;

export const emailOf = (key: string) => `${key}+clerk_test@example.com`;

async function clerk<T>(path: string, init: { method?: string; body?: object } = {}): Promise<T> {
  const response = await fetch(`https://api.clerk.com/v1${path}`, {
    method: init.method ?? 'GET',
    headers: { 'Authorization': `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const json = await response.json();
  if (!response.ok) {
    throw new Error(`Clerk ${init.method ?? 'GET'} ${path}: ${JSON.stringify(json)}`);
  }
  return json as T;
}

type User = { id: string };
type Org = { id: string; name: string };
type Membership = { public_user_data: { user_id: string } };

export async function ensureDemoClerk(extraAdmins: string[] = []) {
  const users: Record<string, string> = {};
  for (const person of STAFF) {
    const email = emailOf(person.key);
    const found = await clerk<User[]>(`/users?email_address=${encodeURIComponent(email)}`);
    const user = found[0] ?? await clerk<User>('/users', {
      method: 'POST',
      body: { email_address: [email], first_name: person.firstName, last_name: person.lastName, skip_password_requirement: true },
    });
    users[person.key] = user.id;
  }

  const orgs = await clerk<{ data: Org[] }>(`/organizations?query=${encodeURIComponent(ORG_NAME)}&limit=10`);
  const org = orgs.data.find(o => o.name === ORG_NAME) ?? await clerk<Org>('/organizations', {
    method: 'POST',
    body: { name: ORG_NAME, created_by: users.thapa },
  });

  const memberships = await clerk<{ data: Membership[] }>(`/organizations/${org.id}/memberships?limit=100`);
  const members = new Set(memberships.data.map(m => m.public_user_data.user_id));
  const wanted = [
    ...STAFF.filter(p => p.signsIn).map(p => ({ userId: users[p.key]!, role: p.admin ? 'org:admin' : 'org:member' })),
    ...extraAdmins.map(userId => ({ userId, role: 'org:admin' })),
  ];
  for (const { userId, role } of wanted) {
    if (!members.has(userId)) {
      await clerk(`/organizations/${org.id}/memberships`, { method: 'POST', body: { user_id: userId, role } });
    }
  }

  return { orgId: org.id, users };
}

if (process.argv[1]?.endsWith('clerk.ts')) {
  void ensureDemoClerk(process.argv.slice(2)).then(result => console.log(JSON.stringify(result, null, 2)));
}
