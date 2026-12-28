import type { OwnershipCheck } from './types';
import { resolveTxt } from 'node:dns/promises';
import { ownershipRecord } from '../domain';

// Proof that the hotel holds the name (Unit 10.4, ADR-033), before anything is asked of the hosting provider:
// the TXT record StayFlo gave it, at `_stayflo.<hostname>`. Read from public DNS by the worker; a name with no
// such record, or a lookup that fails, is "not found yet", and the next check asks again.

export const dnsOwnership: OwnershipCheck = async (hostname, token) => {
  const expected = ownershipRecord(hostname, token);
  try {
    // A TXT record may be split into strings of 255 characters: join each record's parts
    const records = await resolveTxt(expected.name);
    return records.some(parts => parts.join('').trim() === expected.value);
  } catch {
    return false;
  }
};
