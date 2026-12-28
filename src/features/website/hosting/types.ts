import type { DomainRecord } from '../schema';

// The hosting provider behind hotels' own domains (Unit 10.4, ADR-033): it serves the name and issues its
// certificate. Adapters only talk to the provider; the state machine is service/domains.ts.

export type Http = typeof fetch;

/**
 * Why the provider refused. `taken`: the name is on another project or account; `rejected`: refused for good
 * (not a valid or allowed name); `unauthorized`: our token or project is wrong (an operator's problem);
 * `unavailable`: network, timeout, 5xx or 429, worth trying again.
 */
export type HostingFailure = 'taken' | 'rejected' | 'unauthorized' | 'unavailable';

export class HostingError extends Error {
  constructor(readonly reason: HostingFailure, message: string) {
    super(message);
    this.name = 'HostingError';
  }
}

export type DomainState = {
  /** The provider serves the name with a certificate. */
  ready: boolean;
  /** What DNS still needs for the provider: its routing record, and any verification record it asks for. */
  records: DomainRecord[];
};

export type HostingProvider = {
  name: 'vercel' | 'fake';
  /** Adds the name to the hosting project. Already there is success; on another project, `taken`. */
  addDomain: (hostname: string) => Promise<void>;
  /** Whether the name is served yet, and what DNS still needs. Asks the provider to verify again on the way. */
  domainState: (hostname: string) => Promise<DomainState>;
  /** Removes the name from the hosting project. Not there is success. */
  removeDomain: (hostname: string) => Promise<void>;
};

/** Whether the hotel's ownership record is in DNS: `_stayflo.<hostname>` TXT `stayflo-verify=<token>`. */
export type OwnershipCheck = (hostname: string, token: string) => Promise<boolean>;
