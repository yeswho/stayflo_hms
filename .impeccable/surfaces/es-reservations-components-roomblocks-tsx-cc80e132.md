---
version: 1
slug: "es-reservations-components-roomblocks-tsx-cc80e132"
primary_target: "src/features/reservations/components/RoomBlocks.tsx"
related_targets: []
---

Mode: Operate.
Surface: Room assignment (Unit 2.4, FR-7.2 service) in a side sheet on the reservation page, and the Room blocks page `/dashboard/[propertySlug]/room-blocks` (FR-3.3). The tape chart (2.5/2.6) will become the main place to assign; this sheet is the precise, keyboard-first fallback.
Users: front desk (assign, move mid-stay), housekeeping supervisor and front office manager (blocks).
Room sheet: optional "From the night of" (multi-night stays), a radio list of the type's rooms: number (num), HK status in words, what holds it (another confirmation number, out of order), out-of-service flag; taken rooms disabled. Submit names the room ("Assign room 102"). A quiet "Remove the room" for held stays.
Blocks page: a table (room, type, nights as first–last night, reason, Remove) and a "Block a room" sheet with room, type radios explaining the inventory effect, first night and "Back on" (exclusive end, phrased as the return day), reason.
Colour: neutral. No status colours yet (HK colours belong to the tape chart unit); errors in Correction Red only.
States: empty blocks, conflicts (room taken, type oversold), removed/created notices in the status line.
