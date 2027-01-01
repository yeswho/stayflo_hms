import type { KnipConfig } from 'knip';

const config: KnipConfig = {
  // Extra entry points: the Vitest alias target for 'server-only' (see vitest.config.ts), and the
  // Claude Code hook scripts that .claude/settings.json runs, and the sales-video demo scripts (run by hand:
  // scripts/demo/seed.demo.ts through its own Vitest config, the rest with tsx).
  // The worker entry (src/workers/index.ts) is found through the worker:* scripts in package.json.
  entry: ['tests/support/server-only.ts', '.claude/hooks/*.mjs', 'scripts/demo/vitest.config.ts', 'scripts/demo/seed.demo.ts', 'scripts/demo/clerk.ts', 'scripts/demo/record/episode3.ts', 'scripts/demo/record/episode1.ts', 'scripts/demo/record/episode2.ts', 'scripts/demo/video/episode.ts'],
  // Files to exclude from Knip analysis
  ignore: [
    '.claude/skills/**', // vendored third-party skills (skills-lock.json)
    'checkly.config.ts',
    'src/components/ui/*',
    'src/libs/I18n.ts',
  ],
  // Dependencies to ignore during analysis
  ignoreDependencies: [
    '@clerk/shared',
    '@swc/helpers', // Avoid error in CI: "`npm ci` can only install packages when your package.json and package-lock.json or npm-shrinkwrap.json are in sync."
  ],
  // Include custom Playwright test file suffixes
  playwright: {
    entry: ['tests/**/*.@(integ|e2e).ts'],
  },
  // Binaries to ignore during analysis
  ignoreBinaries: [
    'production', // False positive raised with dotenv-cli
    'ffmpeg', // the demo recorder's encoder, installed with Homebrew (scripts/demo/record, scripts/demo/video)
    'ffprobe', // comes with ffmpeg
  ],
  compilers: {
    css: (text: string) => [...text.matchAll(/(?<=@)import[^;]+/g)].join('\n'),
  },
  treatConfigHintsAsErrors: true,
};

export default config;
