---
version: 1
slug: "shboard-propertyslug-rates-plans-page-tsx-b794d34b"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/rates/plans/page.tsx"
related_targets: []
---

# Rate plans (property workspace)

Scope: `/dashboard/[propertySlug]/rates/plans`. Mode: Operate.
Audience and job: the GM or revenue manager sets up how rooms are sold: a base plan such as BAR, and plans that follow it (non-refundable −10 %, corporate −NPR 500), each with a meal plan, a cancellation policy and whether prices include tax. Other roles with rates.read see the list read-only. Prices themselves arrive with the rate grid (Unit 1.4).
Constraints: DESIGN.md (The Front-Desk Ledger); en/ne; shadcn primitives; derivation is one level deep (a parent must be an active base plan); plans are deactivated, never deleted; amounts in the property currency, percentages to two decimals.

## Direction contract

THESIS: The plan list as a ledger with its derivation readable at a glance: base plans as rows, each followed by the plans that follow it, indented under it, with the adjustment as a signed figure ("−10 %", "−NPR 500.00"). It refuses the category default of pricing cards and colour-coded plan chips.
OWN-WORLD: DESIGN.md Front-Desk Ledger: Paper Field, one Sheet White table, Ruled Lines, codes and figures in `num`, Pencil Grey for secondary columns and inactive rows. No colour: nothing on this page carries a state worth red except errors.
STORY: The revenue manager adds BAR as a base plan, then adds NREF following BAR at −10 % with a non-refundable policy, sees it sit under BAR in the list, and later edits CORP's cancellation deadline in the side sheet.
FIRST VIEWPORT: Title row; a section header "Rate plans" with the count and [Add rate plan]; one table: code, name, pricing (Base / "Follows BAR · −10 %"), meal plan, cancellation summary, tax, and Edit. Derived rows indented under their base.
FORM: ledger with nested derived rows; seed: none (pinned) — follows the Rooms page pattern.
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md if a new pattern emerges.
