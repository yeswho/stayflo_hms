import path from 'node:path';
import react from '@vitejs/plugin-react';
import { playwright } from '@vitest/browser-playwright';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  resolve: {
    tsconfigPaths: true,
    alias: {
      // Services and src/server/** import 'server-only'; it throws outside a React Server Components build
      'server-only': path.resolve(import.meta.dirname, 'tests/support/server-only.ts'),
    },
  },
  test: {
    coverage: {
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.stories.{js,jsx,ts,tsx}'],
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'unit',
          include: ['src/**/*.test.{js,ts}'],
          exclude: ['src/hooks/**/*.test.ts', '**/*.int.test.ts', '**/*.pg.test.ts'],
          environment: 'node',
        },
      },
      {
        extends: true,
        test: {
          // In-process PGlite with migrations applied (tests/support/db.ts), one database per file
          name: 'integration',
          include: ['{src,tests}/**/*.int.test.ts'],
          environment: 'node',
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
      {
        extends: true,
        test: {
          // Real multi-connection Postgres for concurrency tests, skipped unless TEST_PG_URL is set
          name: 'pg',
          include: ['{src,tests}/**/*.pg.test.ts'],
          environment: 'node',
          testTimeout: 30_000,
          hookTimeout: 60_000,
          fileParallelism: false,
        },
      },
      {
        extends: true,
        test: {
          name: 'ui',
          include: ['**/*.test.tsx', 'src/hooks/**/*.test.ts'],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            screenshotDirectory: 'vitest-test-results',
            instances: [
              { browser: 'chromium' },
            ],
          },
        },
      },
    ],
    reporters: [
      'default',
      // conditional reporter
      process.env.CI ? 'github-actions' : {},
    ],
    env: {
      ...loadEnv('', process.cwd(), ''), // Expose .env variables to Node.js
      // A developer's own public URL (.env.local, e.g. an ngrok tunnel) must not leak in: tests build links
      // from the request's host, as the app does when it is unset
      NEXT_PUBLIC_APP_URL: '',
    },
  },
  define: {
    'process.env': JSON.stringify({ ...loadEnv('', process.cwd(), 'NEXT_PUBLIC_'), NEXT_PUBLIC_APP_URL: '' }), // Expose .env variables to browser
  },
});
