import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

// The worker runs in plain Node without the app's env (CLAUDE.md rule 9, ARCHITECTURE §8). Bundling it the way
// `worker:build` does shows every module it loads; app-only ones crash it at start (Clerk-keyed Env, the app's
// pool and Logger's top-level await under tsx) even though the bundle itself builds.
const APP_ONLY = ['src/server/db.ts', 'src/libs/DB.ts', 'src/libs/Env.ts', 'src/libs/Logger.ts', 'src/utils/DBConnection.ts'];

describe('worker import graph', () => {
  it('stays clear of app-only modules, next/* and React', async () => {
    const { metafile } = await build({
      entryPoints: ['src/workers/index.ts'],
      bundle: true,
      platform: 'node',
      format: 'esm',
      packages: 'external',
      conditions: ['react-server'],
      metafile: true,
      write: false,
      logLevel: 'silent',
    });
    const files = Object.keys(metafile.inputs);
    const packages = Object.values(metafile.inputs).flatMap(input => input.imports.filter(i => i.external).map(i => i.path));

    expect(files.filter(file => APP_ONLY.includes(file))).toEqual([]);
    expect([...new Set(packages.filter(name => /^(?:next(?:\/|$)|react(?:-dom)?(?:\/|$)|@clerk\/nextjs)/.test(name)))]).toEqual([]);
  }, 30_000);
});
