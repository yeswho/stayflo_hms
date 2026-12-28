import type { DomainRecord } from '../schema';
import type { DomainState, HostingFailure, HostingProvider, Http } from './types';
import { routingRecords } from '../domain';
import { HostingError } from './types';

// Vercel's domains API (Unit 10.4, ADR-033): the project's domains (add, get, verify, remove) and a domain's
// DNS configuration. Vercel issues the certificate itself once the name points at it. Bearer token; `teamId`
// for a team project. Versions differ per endpoint, as Vercel documents them.
// https://vercel.com/docs/rest-api/reference/endpoints/projects/add-a-domain-to-a-project
// https://vercel.com/docs/rest-api/reference/endpoints/domains/get-a-domains-configuration

const API = 'https://api.vercel.com';
const TIMEOUT_MS = 15_000;

export type VercelConfig = { token: string; projectId: string; teamId?: string };

type ProjectDomain = { name: string; apexName: string; verified: boolean; verification?: Array<{ type: string; domain: string; value: string }> };
type DomainConfig = { misconfigured: boolean; recommendedIPv4?: Array<{ rank: number; value: string[] }>; recommendedCNAME?: Array<{ rank: number; value: string }> };

function failureFor(status: number): HostingFailure {
  if (status === 401 || status === 403) {
    return 'unauthorized';
  }
  if (status === 409) {
    return 'taken';
  }
  return status === 429 || status >= 500 ? 'unavailable' : 'rejected';
}

export function vercel(config: VercelConfig, http: Http = fetch): HostingProvider {
  const url = (path: string, query: Record<string, string> = {}) => {
    const params = new URLSearchParams({ ...query, ...(config.teamId ? { teamId: config.teamId } : {}) });
    return `${API}${path}${params.size > 0 ? `?${params}` : ''}`;
  };
  const project = encodeURIComponent(config.projectId);

  /** One call: its status and JSON body (null when the body isn't JSON). Network failures are `unavailable`. */
  const call = async (method: string, target: string, body?: unknown) => {
    let response: Response;
    try {
      response = await http(target, {
        method,
        headers: { Authorization: `Bearer ${config.token}`, Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new HostingError('unavailable', `Vercel could not be reached: ${error instanceof Error ? error.message : String(error)}`);
    }
    const json = await response.json().catch(() => null) as { error?: { code?: string; message?: string } } | null;
    return { status: response.status, ok: response.ok, json };
  };

  const fail = (status: number, json: { error?: { message?: string } } | null): never => {
    throw new HostingError(failureFor(status), json?.error?.message ?? `Vercel answered ${status}.`);
  };

  const getDomain = async (hostname: string) => {
    const result = await call('GET', url(`/v9/projects/${project}/domains/${encodeURIComponent(hostname)}`));
    return result.ok ? result.json as unknown as ProjectDomain : result.status === 404 ? null : fail(result.status, result.json);
  };

  return {
    name: 'vercel',

    async addDomain(hostname) {
      const result = await call('POST', url(`/v10/projects/${project}/domains`), { name: hostname });
      if (result.ok) {
        return;
      }
      // 409 covers "already on this project" (fine) and "on another project or account" (taken): ask which
      if (result.status === 409 && await getDomain(hostname)) {
        return;
      }
      fail(result.status, result.json);
    },

    async domainState(hostname): Promise<DomainState> {
      let domain = await getDomain(hostname);
      if (!domain) {
        throw new HostingError('rejected', 'The domain is not on the Vercel project.');
      }
      if (!domain.verified) {
        // Verification may now pass; a 400 means it doesn't yet, and the records below say why
        const verify = await call('POST', url(`/v9/projects/${project}/domains/${encodeURIComponent(hostname)}/verify`));
        if (verify.ok) {
          domain = { ...domain, ...(verify.json as unknown as ProjectDomain) };
        } else if (verify.status !== 400) {
          fail(verify.status, verify.json);
        }
      }
      const configured = await call('GET', url(`/v6/domains/${encodeURIComponent(hostname)}/config`, { projectIdOrName: config.projectId }));
      if (!configured.ok) {
        fail(configured.status, configured.json);
      }
      const dns = configured.json as unknown as DomainConfig;
      const records: DomainRecord[] = [];
      if (dns.misconfigured) {
        const ipv4 = dns.recommendedIPv4?.find(item => item.rank === 1)?.value[0];
        const cname = dns.recommendedCNAME?.find(item => item.rank === 1)?.value.replace(/\.$/, '');
        records.push(...routingRecords(hostname, domain.apexName, { ipv4, cname }));
      }
      if (!domain.verified) {
        records.push(...(domain.verification ?? [])
          .filter(item => item.type === 'TXT' || item.type === 'CNAME' || item.type === 'A')
          .map(item => ({ type: item.type as DomainRecord['type'], name: item.domain, value: item.value })));
      }
      return { ready: domain.verified && !dns.misconfigured, records };
    },

    async removeDomain(hostname) {
      const result = await call('DELETE', url(`/v9/projects/${project}/domains/${encodeURIComponent(hostname)}`));
      if (!result.ok && result.status !== 404) {
        fail(result.status, result.json);
      }
    },
  };
}
