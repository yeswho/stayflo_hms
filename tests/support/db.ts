import type { PgliteDatabase } from 'drizzle-orm/pglite';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { sql } from 'drizzle-orm';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { Pool } from 'pg';
import * as schema from '@/models/Schema';

const migrationsFolder = path.resolve(import.meta.dirname, '../../migrations');

export type TestDb = {
  client: PGlite;
  db: PgliteDatabase<typeof schema>;
  /** Empties every table in `public` (migrations bookkeeping lives in the `drizzle` schema and is kept). */
  resetDb: () => Promise<void>;
  close: () => Promise<void>;
};

/**
 * In-process PGlite with the same extensions as `pglite-server` and every migration applied.
 * Create one per test file (`beforeAll`), call `resetDb()` between tests, `close()` in `afterAll`.
 */
/** Catalogues a migration seeds (plans, Unit 7.1; their prices abroad, Unit 12.4): kept by resetDb(), as every test expects them. */
const SEEDED_TABLES = ['plan', 'plan_price'];

export async function createTestDb(): Promise<TestDb> {
  const client = await PGlite.create({ extensions: { btree_gist } });
  const db = drizzle({ client, schema });
  await migrate(db, { migrationsFolder });

  return {
    client,
    db,
    resetDb: async () => {
      const { rows } = await client.query<{ tablename: string }>(
        `select tablename from pg_tables where schemaname = 'public' and tablename <> all($1)`,
        [SEEDED_TABLES],
      );
      if (rows.length > 0) {
        const tables = rows.map(r => `"public"."${r.tablename}"`).join(', ');
        await db.execute(sql.raw(`truncate table ${tables} restart identity cascade`));
      }
    },
    close: () => client.close(),
  };
}

/** Real multi-connection Postgres for `*.pg.test.ts`. Only set in CI and with `docker compose up postgres`. */
export const TEST_PG_URL = process.env.TEST_PG_URL;

/** Connection pool to `TEST_PG_URL` with every migration applied. */
export async function createPgTestPool(options: { max?: number } = {}): Promise<Pool> {
  if (!TEST_PG_URL) {
    throw new Error('TEST_PG_URL is not set');
  }
  const pool = new Pool({ connectionString: TEST_PG_URL, max: options.max ?? 4 });
  await migratePg(drizzlePg({ client: pool }), { migrationsFolder });
  return pool;
}
