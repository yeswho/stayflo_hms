import type { TestDb } from '../support/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDb } from '../support/db';

// Spike for ADR-005: PGlite must enforce a gist EXCLUDE constraint mixing `=` on a uuid with `&&` on a daterange.
// The real room_assignment table arrives in Unit 2.4. This throwaway table mirrors its constraint.
const CREATE_SPIKE_TABLE = `
  create table spike_assignment (
    id serial primary key,
    room_id uuid not null,
    stay daterange not null,
    released_at timestamptz,
    exclude using gist (room_id with =, stay with &&) where (released_at is null)
  )`;

const ROOM_A = '00000000-0000-0000-0000-00000000000a';
const ROOM_B = '00000000-0000-0000-0000-00000000000b';

describe('btree_gist on in-process PGlite', () => {
  let t: TestDb;

  const insert = (roomId: string, arrival: string, departure: string, released = false) =>
    t.client.query(
      `insert into spike_assignment (room_id, stay, released_at)
       values ($1, daterange($2::date, $3::date, '[)'), ${released ? 'now()' : 'null'})`,
      [roomId, arrival, departure],
    );

  beforeAll(async () => {
    t = await createTestDb();
    await t.client.exec(CREATE_SPIKE_TABLE);
  });

  beforeEach(async () => {
    await t.resetDb();
  });

  afterAll(async () => {
    await t.close();
  });

  it('is installed by the migrations', async () => {
    const { rows } = await t.client.query(`select 1 from pg_extension where extname = 'btree_gist'`);

    expect(rows).toHaveLength(1);
  });

  it('rejects overlapping stays for the same room with 23P01', async () => {
    await insert(ROOM_A, '2026-12-10', '2026-12-13');

    await expect(insert(ROOM_A, '2026-12-12', '2026-12-14')).rejects.toMatchObject({ code: '23P01' });
  });

  it('allows back-to-back stays because ranges are [arrival, departure)', async () => {
    await insert(ROOM_A, '2026-12-10', '2026-12-13');

    await expect(insert(ROOM_A, '2026-12-13', '2026-12-15')).resolves.toBeDefined();
  });

  it('allows overlapping stays in different rooms', async () => {
    await insert(ROOM_A, '2026-12-10', '2026-12-13');

    await expect(insert(ROOM_B, '2026-12-10', '2026-12-13')).resolves.toBeDefined();
  });

  it('ignores released assignments thanks to the partial constraint', async () => {
    await insert(ROOM_A, '2026-12-10', '2026-12-13', true);

    await expect(insert(ROOM_A, '2026-12-11', '2026-12-12')).resolves.toBeDefined();
  });

  it('resetDb empties public tables between tests', async () => {
    const { rows } = await t.client.query(`select count(*)::int as n from spike_assignment`);

    expect(rows).toEqual([{ n: 0 }]);
  });
});
