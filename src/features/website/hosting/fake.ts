import type { HostingProvider, OwnershipCheck } from './types';
import { routingRecords } from '../domain';
import { HostingError } from './types';

// The fake hosting (Unit 10.4), for development and tests: no network, and no state, so the app and the worker
// agree without sharing memory. Every name succeeds, except on purpose by its first label:
// `no-txt.` (the ownership record is never found), `no-dns.` (never served), `taken.` (on another project),
// `refused.` (refused for good).

const first = (hostname: string) => hostname.split('.')[0];

export const fakeHosting: HostingProvider = {
  name: 'fake',
  async addDomain(hostname) {
    if (first(hostname) === 'taken') {
      throw new HostingError('taken', 'The domain is already assigned to another project.');
    }
    if (first(hostname) === 'refused') {
      throw new HostingError('rejected', 'The domain is not allowed to be used.');
    }
  },
  async domainState(hostname) {
    return first(hostname) === 'no-dns'
      ? { ready: false, records: routingRecords(hostname, null) }
      : { ready: true, records: [] };
  },
  async removeDomain() {},
};

export const fakeOwnership: OwnershipCheck = async hostname => first(hostname) !== 'no-txt';
