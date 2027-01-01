// A small client for fal.ai's queue API (https://fal.ai/docs/model-apis/model-endpoints/queue): submit a
// request, follow it until it completes, return the model's output. The key is FAL_KEY, read from the
// environment or .env.local (never committed).

import { Buffer } from 'node:buffer';
import { existsSync, writeFileSync } from 'node:fs';

for (const file of ['.env', '.env.local']) {
  if (existsSync(file)) {
    process.loadEnvFile(file);
  }
}

export const hasKey = () => Boolean(process.env.FAL_KEY);

type Queued = { request_id: string; status_url: string; response_url: string };
type Status = { status: 'IN_QUEUE' | 'IN_PROGRESS' | 'COMPLETED'; error?: string; error_type?: string };

const headers = () => {
  const key = process.env.FAL_KEY;
  if (!key) {
    throw new Error('FAL_KEY is not set: add FAL_KEY=… to .env.local');
  }
  return { 'Authorization': `Key ${key}`, 'Content-Type': 'application/json' };
};

async function json<T>(response: Response, what: string): Promise<T> {
  if (!response.ok) {
    throw new Error(`${what}: HTTP ${response.status} ${(await response.text()).slice(0, 500)}`);
  }
  return response.json() as Promise<T>;
}

/** Runs one request on a fal model and returns its output. */
export async function run<T>(endpoint: string, input: Record<string, unknown>, label: string): Promise<T> {
  const queued = await json<Queued>(await fetch(`https://queue.fal.run/${endpoint}`, { method: 'POST', headers: headers(), body: JSON.stringify(input) }), `${label}: submit`);
  const started = Date.now();
  for (;;) {
    await new Promise(resolve => setTimeout(resolve, 4000));
    const status = await json<Status>(await fetch(queued.status_url, { headers: headers() }), `${label}: status`);
    if (status.error) {
      throw new Error(`${label}: ${status.error_type ?? 'error'} ${status.error}`);
    }
    if (status.status === 'COMPLETED') {
      break;
    }
    if (Date.now() - started > 20 * 60_000) {
      throw new Error(`${label}: still not done after 20 minutes (request ${queued.request_id})`);
    }
  }
  console.log(`  ${label}: done in ${Math.round((Date.now() - started) / 1000)} s`);
  return json<T>(await fetch(queued.response_url, { headers: headers() }), `${label}: result`);
}

/** Saves a file fal produced. */
export async function download(url: string, file: string) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`download ${url}: HTTP ${response.status}`);
  }
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
}
