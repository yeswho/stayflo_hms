import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dnsOwnership } from './ownership';

// The ownership check (Unit 10.4) reads `_stayflo.<hostname>` from DNS, joining a record's split strings.

const h = vi.hoisted(() => ({ resolveTxt: vi.fn() }));
vi.mock('node:dns/promises', () => ({ resolveTxt: h.resolveTxt }));

describe('DNS ownership check (Unit 10.4)', () => {
  beforeEach(() => {
    h.resolveTxt.mockReset();
  });

  it('finds the record among others, joined from its parts', async () => {
    h.resolveTxt.mockResolvedValue([['v=spf1 -all'], ['stayflo-verify=', 'abc123']]);

    expect(await dnsOwnership('www.fewahotel.com', 'abc123')).toBe(true);
    expect(h.resolveTxt).toHaveBeenCalledWith('_stayflo.www.fewahotel.com');
  });

  it('is not found for another token, no record, or a failed lookup', async () => {
    h.resolveTxt.mockResolvedValueOnce([['stayflo-verify=someone-else']]);

    expect(await dnsOwnership('www.fewahotel.com', 'abc123')).toBe(false);

    h.resolveTxt.mockRejectedValueOnce(Object.assign(new Error('queryTxt ENOTFOUND'), { code: 'ENOTFOUND' }));

    expect(await dnsOwnership('www.fewahotel.com', 'abc123')).toBe(false);

    h.resolveTxt.mockRejectedValueOnce(Object.assign(new Error('queryTxt ESERVFAIL'), { code: 'ESERVFAIL' }));

    expect(await dnsOwnership('www.fewahotel.com', 'abc123')).toBe(false);
  });
});
