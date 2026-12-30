import antfu from '@antfu/eslint-config';
import eslintPluginBetterTailwindcss from 'eslint-plugin-better-tailwindcss';
import playwright from 'eslint-plugin-playwright';
import storybook from 'eslint-plugin-storybook';

// --- Architecture boundaries (CLAUDE.md rules 1 and 9, ARCHITECTURE §4) ---
// Each override restates the whole rule, because a later config block replaces an earlier rule's options.
function boundaries({ rawDb = false, systemTx = false, txHelpers = false, featureApi = false } = {}) {
  return ['error', {
    paths: [
      ...(rawDb
        ? []
        : [{ name: '@/libs/DB', message: 'Use withTenant() from @/server/db. Only src/server/db.ts touches the raw client.' }]),
      ...(systemTx
        ? []
        : [{
            name: '@/server/db',
            importNames: ['withSystem'],
            message: 'withSystem() bypasses RLS. Only the Clerk mirror (webhook and Staff-page sync), the outbox relay, the Stripe billing webhook and platform admin may use it.',
          }]),
    ],
    patterns: [
      ...(featureApi
        ? [{ group: ['@/features/*/*', '!@/features/*/server'], message: 'Inside a feature, import another feature only through its public API: @/features/<name> (or @/features/<name>/server, its server-only API, when its index is shared with client UI).' }]
        : []),
      ...(txHelpers
        ? []
        : [{
            regex: '^(\\./|@/server/)tx$',
            allowTypeImports: true,
            message: 'tenantTransaction/systemTransaction are bound to the database in @/server/db. Use withTenant() there.',
          }]),
    ],
  }];
}

export default antfu(
  {
    react: true,
    nextjs: true,
    typescript: true,

    // Configuration preferences
    lessOpinionated: true,
    isInEditor: false,

    // Code style
    stylistic: {
      semi: true,
    },

    // Format settings
    formatters: {
      /**
       * Format CSS, LESS, SCSS files, also the `<style>` blocks in Vue
       * By default uses Prettier
       */
      css: true,
    },

    // Ignored paths
    ignores: [
      '.alchemy/**/*',
      'migrations/**/*',

      // explicitly allow .claude
      '!.claude/',
      // Vendored third-party skills (pinned in skills-lock.json); never reformat them
      '.claude/skills/**',
      '.agents/skills/**',
    ],
  },
  // --- Tailwind CSS Rules ---
  eslintPluginBetterTailwindcss.configs.recommended,
  {
    settings: {
      'better-tailwindcss': {
        // tailwindcss 4: the path to the entry file of the css based tailwind config (eg: `src/global.css`)
        entryPoint: 'src/styles/global.css',
      },
    },
  },
  // --- E2E Testing Rules ---
  {
    files: [
      '**/*.integ.ts',
      '**/*.e2e.ts',
    ],
    ...playwright.configs['flat/recommended'],
  },
  // --- Storybook Rules ---
  ...storybook.configs['flat/recommended'],
  {
    files: ['src/**/*.{ts,tsx}', 'tests/**/*.ts'],
    rules: { 'ts/no-restricted-imports': boundaries() },
  },
  {
    files: ['src/server/db.ts'],
    rules: { 'ts/no-restricted-imports': boundaries({ rawDb: true, systemTx: true, txHelpers: true }) },
  },
  {
    // Platform admin (ADR-020): withPlatform() wraps withSystem() for /admin, behind requirePlatform()
    files: ['src/server/platform.ts'],
    rules: { 'ts/no-restricted-imports': boundaries({ systemTx: true }) },
  },
  {
    files: ['src/app/api/webhooks/clerk/route.ts'],
    rules: { 'ts/no-restricted-imports': boundaries({ systemTx: true }) },
  },
  {
    // StayFlo's own Stripe billing (ADR-040): no user, and the group comes from Stripe's record, read with StayFlo's key
    files: ['src/app/api/webhooks/stripe-billing/route.ts'],
    rules: { 'ts/no-restricted-imports': boundaries({ systemTx: true }) },
  },
  {
    // The worker owns its connection pool, so it binds the transaction helpers itself (ARCHITECTURE §8)
    files: ['src/workers/**/*.ts'],
    rules: { 'ts/no-restricted-imports': boundaries({ systemTx: true, txHelpers: true }) },
  },
  {
    // Feature code reaches other features only through their index.ts. Routes may import feature internals
    // (components, actions, queries) directly, so server-only services never share a barrel with client UI.
    files: ['src/features/**/*.{ts,tsx}'],
    rules: { 'ts/no-restricted-imports': boundaries({ featureApi: true }) },
  },
  {
    // Staff page "Sync from Clerk": writes the Clerk mirror like the webhook, so it runs in withSystem()
    files: ['src/features/tenancy/clerkResync.ts'],
    rules: { 'ts/no-restricted-imports': boundaries({ systemTx: true, featureApi: true }) },
  },
  {
    // Tests bind the transaction helpers to an in-process database
    files: ['**/*.test.ts', 'tests/**/*.ts'],
    rules: { 'ts/no-restricted-imports': boundaries({ txHelpers: true }) },
  },
  {
    files: ['src/features/**/*.test.ts'],
    rules: { 'ts/no-restricted-imports': boundaries({ txHelpers: true, featureApi: true }) },
  },
  {
    // Money is bigint minor units (CLAUDE.md rule 5). Finance code must not turn amounts into floats.
    // Folders that don't exist yet are listed so the rule is in place when they arrive (Units 1.3, 4.x).
    files: [
      'src/utils/money.ts',
      'src/utils/tax.ts',
      'src/features/{rates,folio,payments,accounting,invoicing,night-audit}/**/*.{ts,tsx}',
    ],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        // Restated from @antfu/eslint-config: a later block replaces the rule's options
        'TSEnumDeclaration[const=true]',
        'TSExportAssignment',
        { selector: 'CallExpression[callee.name=\'parseFloat\']', message: 'Money is bigint minor units: use toMinor() from @/utils/money.' },
        { selector: 'CallExpression[callee.object.name=\'Number\'][callee.property.name=\'parseFloat\']', message: 'Money is bigint minor units: use toMinor() from @/utils/money.' },
        { selector: 'CallExpression[callee.name=\'Number\']', message: 'Number() loses precision on money: keep amounts as bigint (toMinor / BigInt).' },
        { selector: 'CallExpression[callee.property.name=\'toFixed\']', message: 'toFixed() rounds a float: use toDecimalString() or formatMoney() from @/utils/money.' },
      ],
    },
  },
  // --- Custom Rule Overrides ---
  {
    rules: {
      'antfu/no-top-level-await': 'off', // Allow top-level await
      'style/brace-style': ['error', '1tbs'], // Use the default brace style
      'ts/consistent-type-definitions': ['error', 'type'], // Use `type` instead of `interface`
      'react/purity': 'off', // Allow intentional impure render logic when needed
      'react/prefer-destructuring-assignment': 'off', // Vscode doesn't support automatically destructuring, it's a pain to add a new variable
      'react/exhaustive-deps': 'off', // Disable exhaustive-deps in useEffect
      'node/prefer-global/process': 'off', // Allow using `process.env`
      'test/padding-around-all': 'error', // Add padding in test files
      'test/prefer-lowercase-title': 'off', // Allow using uppercase titles in test titles
      'jsdoc/require-jsdoc': 'off', // JSDoc comments are optional
      'jsdoc/require-returns': 'off', // Return types are optional
    },
  },
);
