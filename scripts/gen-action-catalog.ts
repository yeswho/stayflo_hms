import { writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { buildActionCatalog } from '../src/features/platform/actionCatalogSource';

// Regenerates the action catalog /admin lists: `npm run gen:actions`. actionCatalog.test.ts fails when it's stale.
const root = process.cwd();
const entries = buildActionCatalog(root);
writeFileSync(path.join(root, 'src/features/platform/actionCatalog.json'), `${JSON.stringify(entries, null, 2)}\n`);
console.log(`Wrote ${entries.length} actions to src/features/platform/actionCatalog.json`);
