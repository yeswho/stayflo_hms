import type { DomainRecord } from './schema';
import * as z from 'zod';
import { isCustomDomain, normalizeHostname } from '@/libs/SiteHost';

// A hotel's own domain for its site (Unit 10.4, ARCHITECTURE §7.6, ADR-033). Pure: the editor shows the same
// records and checks the same input as the service.

/** How long a claim keeps being checked before it fails: DNS changes can take a day or two to spread. */
export const CHECK_WINDOW_HOURS = 72;

/**
 * When the next check runs, after `checks` in this chain: every minute for the first ten (the hotel is
 * probably at its DNS settings now), every 5 minutes for the next hour, then every 15 minutes.
 */
export function nextCheckDelayMs(checks: number): number {
  if (checks < 10) {
    return 60_000;
  }
  return checks < 22 ? 5 * 60_000 : 15 * 60_000;
}

/** The record that proves the hotel holds the name; checked before anything is asked of the hosting provider. */
export function ownershipRecord(hostname: string, token: string): DomainRecord {
  return { type: 'TXT', name: `_stayflo.${hostname}`, value: `stayflo-verify=${token}` };
}

// Suffixes under which a name has three labels at its root, for the markets we sell in and their neighbours.
// Only a first guess for the instructions: the hosting provider's answer replaces it after the first check.
const TWO_PART_SUFFIXES = new Set([
  'com.np',
  'org.np',
  'net.np',
  'edu.np',
  'gov.np',
  'info.np',
  'name.np',
  'coop.np',
  'mil.np',
  'co.in',
  'net.in',
  'org.in',
  'firm.in',
  'gen.in',
  'ind.in',
  'co.uk',
  'org.uk',
  'com.au',
  'net.au',
  'co.nz',
  'com.bd',
  'com.pk',
  'com.lk',
  'com.bt',
  'com.cn',
  'co.jp',
  'com.sg',
  'com.my',
  'co.th',
]);

/** The name's root (`www.hotel.com.np` → `hotel.com.np`), guessed from its suffix. */
function guessApex(hostname: string): string {
  const labels = hostname.split('.');
  const size = TWO_PART_SUFFIXES.has(labels.slice(-2).join('.')) ? 3 : 2;
  return labels.slice(-size).join('.');
}

/** Vercel's published defaults: an A record at a root name, a CNAME below it. */
const DEFAULT_IPV4 = '76.76.21.21';
const DEFAULT_CNAME = 'cname.vercel-dns.com';

/**
 * The record that sends the name's visitors to the hosting provider: an A record for a root name (a root can't
 * carry a CNAME), else a CNAME. `apexName` from the provider when known, else guessed.
 */
export function routingRecords(hostname: string, apexName: string | null, recommended: { ipv4?: string; cname?: string } = {}): DomainRecord[] {
  return (apexName ?? guessApex(hostname)) === hostname
    ? [{ type: 'A', name: hostname, value: recommended.ipv4 ?? DEFAULT_IPV4 }]
    : [{ type: 'CNAME', name: hostname, value: recommended.cname ?? DEFAULT_CNAME }];
}

/**
 * The hostname input, as typed or pasted. `siteDomain` and `allowTest` come from the installation, so the
 * schema is built per call: StayFlo's own names are refused, and `.test` names only with the fake hosting.
 */
export function domainInput(siteDomain: string, options: { allowTest?: boolean } = {}) {
  return z.object({
    hostname: z.string().max(300).transform((value, context) => {
      const hostname = normalizeHostname(value);
      if (!hostname || !isCustomDomain(hostname, siteDomain, options)) {
        context.addIssue({ code: 'custom', message: 'invalid' });
        return z.NEVER;
      }
      return hostname;
    }),
  });
}

/** The action's own schema: any string; the service checks it with `domainInput` against the installation. */
export const AddDomainInput = z.object({ hostname: z.string().min(1).max(300) });
export const CheckDomainInput = z.object({});
export const RemoveDomainInput = z.object({});

type DomainStatus = 'pending' | 'active' | 'failed';
type DomainFailure = 'ownership_not_found' | 'dns_not_pointing' | 'taken' | 'rejected';

/** The domain as the editor shows it. */
export type DomainView = {
  hostname: string;
  status: DomainStatus;
  failureReason: DomainFailure | null;
  /** The ownership record first, then what the hosting provider needs. */
  ownership: DomainRecord;
  routing: DomainRecord[];
  ownershipOk: boolean | null;
  routingOk: boolean | null;
  lastCheckedAt: string | null;
  verifiedAt: string | null;
  checkDeadline: string;
};
