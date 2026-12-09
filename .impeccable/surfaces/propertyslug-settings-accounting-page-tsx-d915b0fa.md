---
version: 1
slug: "propertyslug-settings-accounting-page-tsx-d915b0fa"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/settings/accounting/page.tsx"
related_targets: []
---

Mode: Operate, desktop first. Unit 4.1 accounting settings (/dashboard/[slug]/settings/accounting, FR-12.1, FR-12.2). Three hairline tables stacked, each with a one-line explanation and an outline "New …" button: Charge codes (code in figures, name with role badge, category, revenue account as code + name, taxes as codes with slab ranges in muted text), Taxes (code, name, "In the price" badge, today's rate right-aligned — percentages in tabular figures, fixed amounts as words with the amount, order, owed-to account, the next change "15% from 10 Dec 2026"), Chart of accounts (code, name, role badge, type). Edits in the right side sheet: a tax rate never edits in place — "Change rate" asks for a from date or ends the tax. Without accounting.manage it is the same tables without buttons. Empty state for properties created before Unit 4.1: one card that adds the standard Nepal setup. Colour only for errors.
