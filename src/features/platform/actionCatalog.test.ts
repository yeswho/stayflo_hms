import type { ActionEntry } from './actionCatalogModel';
import process from 'node:process';
import { describe, expect, it } from 'vitest';
import en from '@/locales/en.json';
import ne from '@/locales/ne.json';
import catalog from './actionCatalog.json';
import { buildActionCatalog } from './actionCatalogSource';

const entries = catalog as ActionEntry[];

/** `a.b.c` → messages.a.b.c, or undefined. */
function lookup(messages: unknown, id: string): unknown {
  return id.split('.').reduce<unknown>((node, key) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[key] : undefined), messages);
}

function leaves(node: unknown, prefix = ''): string[] {
  return Object.entries(node as Record<string, unknown>).flatMap(([key, value]) => (typeof value === 'string' ? [`${prefix}${key}`] : leaves(value, `${prefix}${key}.`)));
}

describe('action catalog (/admin)', () => {
  it('matches the source: run `npm run gen:actions` after adding or changing an action', () => {
    expect(buildActionCatalog(process.cwd())).toEqual(entries);
  }, 120_000);

  it('lists every action once, staff and platform ones with the permission they check', () => {
    expect(new Set(entries.map(e => e.id)).size).toBe(entries.length);
    expect(entries.filter(e => (e.kind === 'staff' || e.kind === 'platform') && !e.permission)).toEqual([]);
    expect(entries.filter(e => e.kind === 'staff' && e.scope !== 'property' && e.scope !== 'org')).toEqual([]);
    expect(entries.find(e => e.id === 'frontdesk.check_in')).toMatchObject({ kind: 'staff', scope: 'property', permission: 'frontdesk.checkin', idempotent: true, exportName: 'checkIn' });
    // A platformAction wrapped by an exported function is listed under that export
    expect(entries.find(e => e.id === 'storage.target_save')).toMatchObject({ kind: 'platform', exportName: 'saveStorageTarget' });
  });

  // check:i18n skips AdminActionDocs (its keys are the action ids, looked up dynamically): coverage is checked here
  it('describes every action in English and Nepali, and nothing else', () => {
    for (const messages of [en, ne]) {
      expect(entries.filter(e => typeof lookup(messages.AdminActionDocs, e.id) !== 'string').map(e => e.id)).toEqual([]);
      expect(leaves(messages.AdminActionDocs).sort()).toEqual(entries.map(e => e.id).sort());
    }
  });
});
