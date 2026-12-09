---
version: 1
slug: "shboard-propertyslug-night-audit-page-tsx-71e0bbf5"
primary_target: "src/app/[locale]/(auth)/dashboard/[propertySlug]/night-audit/page.tsx"
related_targets: []
---

Night audit (/dashboard/[propertySlug]/night-audit, Unit 4.9). Operate mode, staff PMS. Who: the night auditor (or accountant, GM) at the end of the shift, desktop. Top line: "Business date" with the AD · BS date, the day's state when not open, and on the right a status sentence: how many items still need resolving or acknowledging, or that all pre-checks are clear. Then four checks in a fixed order, each a heading with its count in mono, a one-line hint saying what acknowledging means (arrivals become no-shows with the plan's fee; due-outs stay in house; house balances carry forward; gateway requests stay waiting), an "Acknowledge all n" outline button when more than one is open, and a hairline list: the item's number or payee as a link to where it is resolved, a muted detail line, a mono figure (balance, amount, "Due <date>" for late arrivals), and a ghost "Acknowledge" or a muted "Acknowledged by <name> at <time>". Empty checks say so in one muted line. Read-only once the day is auditing. Neutral monochrome; no colour except the error alert. The Start audit button and run progress arrive with Unit 4.10 on this page.
