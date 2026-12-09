import type { Pool } from 'pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgTestPool, TEST_PG_URL } from '../support/db';

// Spike for ADR-005 on real multi-connection Postgres: two concurrent transactions booking the same room
// for overlapping nights. The second must block on the first and then fail with 23P01. PGlite can't show
// this because it runs one connection at a time.
describe.skipIf(!TEST_PG_URL)('btree_gist exclusion under concurrency (real Postgres)', () => {
  const table = `spike_assignment_${randomUUID().replaceAll('-', '')}`;
  const room = randomUUID();
  let pool: Pool;

  const insertSql = `insert into ${table} (room_id, stay) values ($1, daterange($2::date, $3::date, '[)'))`;

  beforeAll(async () => {
    pool = await createPgTestPool();
    await pool.query(`
      create table ${table} (
        id serial primary key,
        room_id uuid not null,
        stay daterange not null,
        exclude using gist (room_id with =, stay with &&)
      )`);
  });

  afterAll(async () => {
    await pool?.query(`drop table if exists ${table}`);
    await pool?.end();
  });

  it('lets exactly one of two concurrent overlapping bookings commit', async () => {
    const first = await pool.connect();
    const second = await pool.connect();

    try {
      await first.query('begin');
      await second.query('begin');

      await first.query(insertSql, [room, '2026-12-10', '2026-12-13']);
      // Blocks on the first transaction's uncommitted row until it commits.
      // The handler is attached now so the rejection is never reported as unhandled.
      const blocked = second.query(insertSql, [room, '2026-12-12', '2026-12-14']).then(() => null, (error: unknown) => error);
      await first.query('commit');

      expect(await blocked).toMatchObject({ code: '23P01' });

      await second.query('rollback');
    } finally {
      first.release();
      second.release();
    }

    const { rows } = await pool.query(`select count(*)::int as n from ${table}`);

    expect(rows).toEqual([{ n: 1 }]);
  });
});
