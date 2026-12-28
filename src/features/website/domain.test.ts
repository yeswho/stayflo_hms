import { describe, expect, it } from 'vitest';
import { domainInput, nextCheckDelayMs, ownershipRecord, routingRecords } from './domain';

// A hotel's own domain (Unit 10.4): the records the editor asks for, the input it accepts, and the pace of checks.

describe('custom domain model (Unit 10.4)', () => {
  it('asks for an ownership TXT record under _stayflo', () => {
    expect(ownershipRecord('www.fewahotel.com', 'abc123')).toEqual({ type: 'TXT', name: '_stayflo.www.fewahotel.com', value: 'stayflo-verify=abc123' });
  });

  it('routes a root name with an A record and anything below it with a CNAME', () => {
    expect(routingRecords('fewahotel.com', null)).toEqual([{ type: 'A', name: 'fewahotel.com', value: '76.76.21.21' }]);
    expect(routingRecords('www.fewahotel.com', null)).toEqual([{ type: 'CNAME', name: 'www.fewahotel.com', value: 'cname.vercel-dns.com' }]);
    // A Nepali or Indian root has three labels
    expect(routingRecords('fewahotel.com.np', null)[0]!.type).toBe('A');
    expect(routingRecords('www.fewahotel.com.np', null)[0]!.type).toBe('CNAME');
    expect(routingRecords('tajhotel.co.in', null)[0]!.type).toBe('A');
  });

  it('trusts the provider\'s root name and recommended values over the guess', () => {
    expect(routingRecords('hotel.example.org', 'hotel.example.org', { ipv4: '216.198.79.1' })).toEqual([{ type: 'A', name: 'hotel.example.org', value: '216.198.79.1' }]);
    expect(routingRecords('www.fewahotel.com', 'fewahotel.com', { cname: 'abc.vercel-dns-017.com' })).toEqual([{ type: 'CNAME', name: 'www.fewahotel.com', value: 'abc.vercel-dns-017.com' }]);
  });

  it('reads the domain as typed, refusing StayFlo\'s own names and test names unless faked', () => {
    const live = domainInput('stayflo.com');

    expect(live.parse({ hostname: 'https://WWW.FewaHotel.com/' })).toEqual({ hostname: 'www.fewahotel.com' });
    expect(live.safeParse({ hostname: 'fewa.stayflo.com' }).success).toBe(false);
    expect(live.safeParse({ hostname: 'fewa.test' }).success).toBe(false);
    expect(live.safeParse({ hostname: 'not a domain' }).success).toBe(false);
    expect(domainInput('localhost:3000', { allowTest: true }).parse({ hostname: 'fewa.test' })).toEqual({ hostname: 'fewa.test' });
  });

  it('checks every minute at first, then every 5, then every 15', () => {
    expect([0, 9, 10, 21, 22, 300].map(nextCheckDelayMs)).toEqual([60_000, 60_000, 300_000, 300_000, 900_000, 900_000]);
  });
});
