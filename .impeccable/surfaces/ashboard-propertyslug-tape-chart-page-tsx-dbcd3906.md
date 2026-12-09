---
version: 1
slug: "ashboard-propertyslug-tape-chart-page-tsx-dbcd3906"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/tape-chart/page.tsx"
related_targets: []
---

Mode: Operate. Update for Unit 2.6 (tape chart interactions, FR-7.2/7.3) on the Unit 2.5 surface.
Drag a bar up/down to another room of its type (axis-locked: nights don't change) or to the type's No room lane; the row under the pointer tints Margin Tint when the stay fits, Correction Red hairline + 5% red wash when it doesn't (taken, other type): an error state, so red is earned. The dragged bar gets the ink focus ring; no shadow, no lift animation. Drop shows the move at once (pending bar at 70% opacity, aria-busy) and the status line confirms; a refusal puts the bar back and says why in red (role=alert). Bars' ends (8px handles, ew-resize cursor) drag to change dates for confirmed stays; the bar previews the new length, then a side sheet re-quotes (now vs new dates, nights before/after, totals) before Save. Keyboard: Alt+Up/Down moves, Alt+Left/Right departure, Alt+Shift arrival. Auto-assign arrivals: one outline button top right of the chart, result in the status line. The chart auto-scrolls when a bar is held near its top/bottom edge.
