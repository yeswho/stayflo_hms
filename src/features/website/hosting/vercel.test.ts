import type { Http } from './types';
import { describe, expect, it } from 'vitest';
import { fakeHosting, fakeOwnership } from './fake';
import { HostingError } from './types';
import { vercel } from './vercel';

// The Vercel adapter (Unit 10.4) against a recorded fake `fetch`: the documented paths, versions and team
// query, how 409 is told apart, and what DNS still needs when the name isn't served yet.

type Reply = { status: number; body?: unknown };

function recorder(replies: Record<string, Reply | Reply[]>) {
  const calls: Array<{ method: string; url: string; body?: unknown; auth?: string }> = [];
  const http: Http = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined, auth: (init?.headers as Record<string, string>)?.Authorization });
    const key = `${method} ${url.replace('https://api.vercel.com', '').replace(/\?.*$/, '')}`;
    const entry = replies[key];
    const reply = Array.isArray(entry) ? entry.shift() : entry;
    if (!reply) {
      throw new Error(`unexpected ${key}`);
    }
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status });
  };
  return { http, calls };
}

const config = { token: 'tok_1', projectId: 'prj_1', teamId: 'team_1' };
const SERVED = { name: 'www.fewahotel.com', apexName: 'fewahotel.com', projectId: 'prj_1', verified: true };

describe('Vercel hosting (Unit 10.4)', () => {
  it('adds the name to the project with the bearer token and the team', async () => {
    const { http, calls } = recorder({ 'POST /v10/projects/prj_1/domains': { status: 200, body: SERVED } });

    await vercel(config, http).addDomain('www.fewahotel.com');

    expect(calls).toEqual([{ method: 'POST', url: 'https://api.vercel.com/v10/projects/prj_1/domains?teamId=team_1', body: { name: 'www.fewahotel.com' }, auth: 'Bearer tok_1' }]);
  });

  it('treats a 409 as success when the name is already on this project, else as taken', async () => {
    const ours = recorder({
      'POST /v10/projects/prj_1/domains': { status: 409, body: { error: { message: 'already exists' } } },
      'GET /v9/projects/prj_1/domains/www.fewahotel.com': { status: 200, body: SERVED },
    });

    await expect(vercel(config, ours.http).addDomain('www.fewahotel.com')).resolves.toBeUndefined();

    const theirs = recorder({
      'POST /v10/projects/prj_1/domains': { status: 409, body: { error: { message: 'The domain is already assigned to another Vercel project' } } },
      'GET /v9/projects/prj_1/domains/www.fewahotel.com': { status: 404 },
    });

    await expect(vercel(config, theirs.http).addDomain('www.fewahotel.com')).rejects.toMatchObject({ reason: 'taken' });
  });

  it.each([
    [400, 'rejected'],
    [401, 'unauthorized'],
    [403, 'unauthorized'],
    [429, 'unavailable'],
    [503, 'unavailable'],
  ] as const)('sorts a %i on add into %s', async (status, reason) => {
    const { http } = recorder({ 'POST /v10/projects/prj_1/domains': { status } });

    await expect(vercel(config, http).addDomain('www.fewahotel.com')).rejects.toEqual(expect.objectContaining({ reason }));
  });

  it('calls a network failure unavailable', async () => {
    const http: Http = async () => {
      throw new TypeError('fetch failed');
    };

    await expect(vercel(config, http).addDomain('www.fewahotel.com')).rejects.toBeInstanceOf(HostingError);
    await expect(vercel(config, http).addDomain('www.fewahotel.com')).rejects.toMatchObject({ reason: 'unavailable' });
  });

  it('is ready when the name is verified and configured', async () => {
    const { http, calls } = recorder({
      'GET /v9/projects/prj_1/domains/www.fewahotel.com': { status: 200, body: SERVED },
      'GET /v6/domains/www.fewahotel.com/config': { status: 200, body: { misconfigured: false, configuredBy: 'CNAME', acceptedChallenges: [], recommendedIPv4: [], recommendedCNAME: [] } },
    });

    expect(await vercel(config, http).domainState('www.fewahotel.com')).toEqual({ ready: true, records: [] });
    expect(calls.at(-1)!.url).toBe('https://api.vercel.com/v6/domains/www.fewahotel.com/config?projectIdOrName=prj_1&teamId=team_1');
  });

  it('asks Vercel to verify again, and lists the routing and verification records still missing', async () => {
    const { http, calls } = recorder({
      'GET /v9/projects/prj_1/domains/www.fewahotel.com': { status: 200, body: { ...SERVED, verified: false, verification: [{ type: 'TXT', domain: '_vercel.fewahotel.com', value: 'vc-domain-verify=www.fewahotel.com,abc', reason: 'pending_domain_verification' }] } },
      'POST /v9/projects/prj_1/domains/www.fewahotel.com/verify': { status: 400, body: { error: { code: 'missing_txt_record' } } },
      'GET /v6/domains/www.fewahotel.com/config': { status: 200, body: { misconfigured: true, configuredBy: null, acceptedChallenges: [], recommendedIPv4: [{ rank: 1, value: ['76.76.21.21'] }], recommendedCNAME: [{ rank: 2, value: 'cname.vercel-dns.com.' }, { rank: 1, value: 'abc.vercel-dns-017.com.' }] } },
    });

    expect(await vercel(config, http).domainState('www.fewahotel.com')).toEqual({
      ready: false,
      records: [
        { type: 'CNAME', name: 'www.fewahotel.com', value: 'abc.vercel-dns-017.com' },
        { type: 'TXT', name: '_vercel.fewahotel.com', value: 'vc-domain-verify=www.fewahotel.com,abc' },
      ],
    });
    expect(calls.map(call => call.method)).toEqual(['GET', 'POST', 'GET']);
  });

  it('gives an A record for a root name', async () => {
    const { http } = recorder({
      'GET /v9/projects/prj_1/domains/fewahotel.com': { status: 200, body: { ...SERVED, name: 'fewahotel.com' } },
      'GET /v6/domains/fewahotel.com/config': { status: 200, body: { misconfigured: true, configuredBy: null, acceptedChallenges: [], recommendedIPv4: [{ rank: 1, value: ['216.198.79.1'] }], recommendedCNAME: [] } },
    });

    expect((await vercel(config, http).domainState('fewahotel.com')).records).toEqual([{ type: 'A', name: 'fewahotel.com', value: '216.198.79.1' }]);
  });

  it('removes the name, and a name already gone is fine', async () => {
    const gone = recorder({ 'DELETE /v9/projects/prj_1/domains/www.fewahotel.com': { status: 404 } });

    await expect(vercel(config, gone.http).removeDomain('www.fewahotel.com')).resolves.toBeUndefined();

    const down = recorder({ 'DELETE /v9/projects/prj_1/domains/www.fewahotel.com': { status: 502 } });

    await expect(vercel(config, down.http).removeDomain('www.fewahotel.com')).rejects.toMatchObject({ reason: 'unavailable' });
  });

  it('leaves the team out for a personal project', async () => {
    const { http, calls } = recorder({ 'DELETE /v9/projects/prj_1/domains/www.fewahotel.com': { status: 200, body: {} } });

    await vercel({ token: 'tok_1', projectId: 'prj_1' }, http).removeDomain('www.fewahotel.com');

    expect(calls[0]!.url).toBe('https://api.vercel.com/v9/projects/prj_1/domains/www.fewahotel.com');
  });
});

describe('fake hosting (Unit 10.4)', () => {
  it('succeeds except on purpose, by the first label', async () => {
    await expect(fakeHosting.addDomain('www.fewa.test')).resolves.toBeUndefined();
    await expect(fakeHosting.addDomain('taken.fewa.test')).rejects.toMatchObject({ reason: 'taken' });
    await expect(fakeHosting.addDomain('refused.fewa.test')).rejects.toMatchObject({ reason: 'rejected' });
    expect(await fakeHosting.domainState('www.fewa.test')).toEqual({ ready: true, records: [] });
    expect((await fakeHosting.domainState('no-dns.fewa.test')).ready).toBe(false);
    expect(await fakeOwnership('www.fewa.test', 't')).toBe(true);
    expect(await fakeOwnership('no-txt.fewa.test', 't')).toBe(false);
  });
});
