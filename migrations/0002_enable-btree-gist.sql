-- btree_gist lets a GiST index mix scalar equality (room_id WITH =) with range overlap (stay WITH &&).
-- Required by the room_assignment EXCLUDE constraint (ARCHITECTURE ADR-005).
CREATE EXTENSION IF NOT EXISTS btree_gist;
