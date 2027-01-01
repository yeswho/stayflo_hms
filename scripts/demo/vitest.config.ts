import path from 'node:path';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

// Runs the demo seed (scripts/demo/seed.demo.ts) against the development database in .env, with the same
// module setup as the integration tests. Not part of `npm run test`.
const root = path.resolve(import.meta.dirname, '../..');
const fileEnv = loadEnv('', root, '');

export default defineConfig({
  root,
  resolve: {
    tsconfigPaths: true,
    alias: {
      'server-only': path.resolve(root, 'tests/support/server-only.ts'),
    },
  },
  test: {
    include: ['scripts/demo/**/*.demo.ts'],
    environment: 'node',
    testTimeout: 30 * 60_000,
    fileParallelism: false,
    // DEMO_DATABASE_URL points a trial run at a throwaway database instead of the development one
    env: { ...fileEnv, DATABASE_URL: process.env.DEMO_DATABASE_URL || fileEnv.DATABASE_URL!, NEXT_PUBLIC_APP_URL: '' },
  },
});
