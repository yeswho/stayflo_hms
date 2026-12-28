import type { CbmsRequest } from './payload';

// The CBMS endpoint (Unit 11.1, ADR-034): IRD's, or a fake one for development and tests. The client only
// carries a request and its reply; payload.ts reads the reply and the sync job decides what it means.

export type Http = typeof fetch;

/** The reply as received: its HTTP status and body. */
type CbmsReply = { status: number; body: string };

/** Network failure or timeout: IRD wasn't reached, so the post is tried again. */
export class CbmsUnreachable extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CbmsUnreachable';
  }
}

export type CbmsClient = { name: 'ird' | 'fake'; post: (request: CbmsRequest) => Promise<CbmsReply> };

/** How long a post may take before it counts as unreachable. */
const TIMEOUT_MS = 20_000;

export function irdCbms(baseUrl: string, http: Http = fetch): CbmsClient {
  return {
    name: 'ird',
    async post(request) {
      try {
        const response = await http(`${baseUrl}${request.path}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Accept': 'application/json, text/plain' },
          body: request.body,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        return { status: response.status, body: await response.text() };
      } catch (error) {
        throw new CbmsUnreachable(error instanceof Error ? error.message : String(error));
      }
    },
  };
}

/**
 * Answers like CBMS without sending anything: `200`, or for a login named `fake-100`, `fake-104` or
 * `fake-105` that code, and for `fake-down` no answer at all.
 */
export const fakeCbms: CbmsClient = {
  name: 'fake',
  async post(request) {
    const code = /^fake-(\d{3})$/.exec(request.username)?.[1];
    if (request.username === 'fake-down') {
      throw new CbmsUnreachable('fake CBMS is down');
    }
    return { status: 200, body: code ?? '200' };
  },
};
